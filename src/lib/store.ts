import { byText } from "../../shared/collate";
import { renameLinks, withoutFile } from "./links";
import { normalizeWorkspace } from "../../shared/frontmatter";
import { folderAfterWorkspaceDeletion, movedFolder } from "./workspace";
import { ulid } from "ulid";
import type { Page } from "../../shared/types";
import * as idb from "./idb";
import { indexDocs, removeDocs } from "./search";
import { merge3 } from "./merge";
import { remoteP } from "./remote";
import { ServerError, type Remote, type SaveResult } from "./remote/types";
import { abandonUploads, isUploading } from "./uploads";
import { mentionLines, peopleOf } from "./people";
import { personalSet, personalValue } from "./personal";
import type { Task } from "./tasks";
import { setRunTask } from "./runs";
import { errorText } from "./errorText";

/**
 * ローカル優先のストア。保存先は社内サーバー（Remote で差し替え可能）。
 * - 全ページをメモリに持ち、画面はここから同期的に描く（遷移・検索で待たない）
 * - 変更は即メモリと IndexedDB に入れ、outbox に積んで少し止まったらサーバーへ送る
 * - 他の人の変更は、中継からの「変わった」の合図か定期確認で、サーバーの差分を取りに行く
 */

export type OutboxItem = {
  id: string;
  baseEtag: string | null;
  baseTitle: string;
  baseBody: string;
  /** 編集を始めた時の置き場所。その間に他の人が移していたら、移した先に従う */
  baseFolder?: string | null;
  /** 送ったが返事が無かった中身（最初と最後）。届いていた時に、自分の書いた分とぶつけないため */
  lost?: Pick<Page, "title" | "body">[];
  /** 置き換える前の版を、間隔に関わらず履歴に残してもらう */
  keep?: boolean;
  savedTitle: string | null; // 前回保存したタイトル
  rev: number;
  conflict?: Page;
  /** 自動の書き換え（リンク名の追従・置き場所の移動など）だけで、本人が書いた分は無い */
  auto?: boolean;
  /** サーバーが受け付けなかった理由。次に編集するか「もう一度送る」まで送らない */
  error?: string;
  /** 削除の送り残し。消した時の中身を持ち、届くまで何度でも送る。edited は消す前の編集も送れていない印 */
  trash?: { page: Page; edited: boolean };
};

export type SaveState = "saved" | "pending" | "error" | "offline";

type UndoAction = {
  undo: () => void | Promise<void>;
  redo: () => void | Promise<void>;
};
const undoStack: UndoAction[] = [];
const redoStack: UndoAction[] = [];

export function recordUndo(action: UndoAction) {
  undoStack.push(action);
  redoStack.length = 0;
}

/** つながらない時など、できなかった操作はなくさずに残し、理由を知らせる */
async function attempt(fn: UndoAction["undo"]) {
  try {
    await fn();
    return true;
  } catch (e) {
    appToast(`できませんでした。${errorText(e)}`);
    return false;
  }
}

export async function undo() {
  const action = undoStack.pop();
  if (!action) return false;
  if (!(await attempt(action.undo))) return (undoStack.push(action), false);
  redoStack.push(action);
  return true;
}

export async function redo() {
  const action = redoStack.pop();
  if (!action) return false;
  if (!(await attempt(action.redo))) return (redoStack.push(action), false);
  undoStack.push(action);
  return true;
}

// 打鍵が0.8秒止まったらサーバーへ送る（手元への保存は即時）。社内 LAN なら往復は数ミリ秒
const SAVE_DELAY = 800;
const POLL_MS = 60_000; // 合図は WebSocket で即時に届く。これは取りこぼし対策

/** kind が mention なら @名前 で呼ばれたお知らせで、line がその行。無ければページの更新 */
export type Notice = { pageId: string; by: string; at: number; read: boolean; kind?: "mention"; line?: string };

export const state = {
  ready: false,
  me: "",
  needLogin: false,
  syncing: false,
  firstSyncDone: false,
  pages: new Map<string, Page>(),
  outbox: new Map<string, OutboxItem>(),
  recent: [] as { id: string; at: number }[],
  /** 自分が書いたことのあるページ（更新のお知らせの対象）。この端末だけに覚える */
  mine: new Set<string>(),
  notices: [] as Notice[],
  /** 開いたことのあるページ。「前に見た時からの変更」を控える対象。この端末だけに覚える */
  opened: new Set<string>(),
  /** 見ていない間に変わったページ。前に見た時の本文を kv の seen:ID に控えてある */
  unseen: new Set<string>(),
  saveState: "saved" as SaveState,
  presence: new Map<string, { email: string; at: number }[]>(),
  error: "",
};

let remote: Remote;

// ---- 購読 ----
let tick = 0;
const listeners = new Set<() => void>();
let notifyQueued = false;
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const getTick = () => tick;
let workspaceTick = 0;
let referenceTick = 0;
const ownReferenceChanges = new Map<string, number>();
export const getWorkspaceTick = () => workspaceTick;
// 自ページの編集は、自ページ以外からの被リンク・言及に影響しない。
export const getReferenceTick = (id: string) => referenceTick - (ownReferenceChanges.get(id) ?? 0);

function pageChanged(before: Page | undefined, after: Page | undefined) {
  const id = (after ?? before)!.id;
  if (!before || !after || before.title !== after.title || before.folder !== after.folder) workspaceTick++;
  if (!before || !after || before.body !== after.body || before.title !== after.title || before.folder !== after.folder || before.updatedAt !== after.updatedAt) {
    referenceTick++;
    ownReferenceChanges.set(id, (ownReferenceChanges.get(id) ?? 0) + 1);
  }
  if (!after) ownReferenceChanges.delete(id);
}

export function notify() {
  tick++;
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    listeners.forEach((l) => l());
  });
}

/** 読んだ確認（reads.ts）を取り直す合図。reads.ts がこのファイルを使うので、向こうから登録してもらう */
let readsChanged = () => {};
export const onReadsChanged = (fn: () => void) => void (readsChanged = fn);

const pageListeners = new Map<string, Set<(p: Page, remote: boolean) => void>>();
export function subscribePage(id: string, fn: (p: Page, remote: boolean) => void) {
  let set = pageListeners.get(id);
  if (!set) pageListeners.set(id, (set = new Set()));
  set.add(fn);
  return () => set!.delete(fn);
}
const emitPage = (p: Page, isRemote: boolean) => pageListeners.get(p.id)?.forEach((f) => f(p, isRemote));

const toSearchDoc = (p: Page) => ({ id: p.id, title: p.title, body: p.body, folder: p.folder, updatedBy: p.updatedBy, updatedAt: p.updatedAt });

function putPage(p: Page) {
  pageChanged(state.pages.get(p.id), p);
  state.pages.set(p.id, p);
  idb.put("pages", p.id, p);
}
function putOutbox(o: OutboxItem) {
  state.outbox.set(o.id, o);
  idb.put("outbox", o.id, o);
}
function dropOutbox(id: string) {
  state.outbox.delete(id);
  idb.del("outbox", id);
}

// ---- 起動 ----
export async function boot() {
  const [pages, outbox, me, recent, mine, notices, opened, unseen] = await Promise.all([
    idb.getAll<Page>("pages"),
    idb.getAll<OutboxItem>("outbox"),
    idb.kvGet<string>("me"),
    idb.kvGet<{ id: string; at: number }[]>("recent"),
    idb.kvGet<string[]>("mine"),
    idb.kvGet<Notice[]>("notices"),
    idb.kvGet<string[]>("opened"),
    idb.kvGet<string[]>("unseen"),
  ]);
  // 以前は IndexedDB に置いていた。使っていた端末では、その分を引き継ぐ
  state.mine = new Set(mineIds.open(mine ?? []));
  state.notices = noticeList.open(notices ?? []);
  for (const p of pages) {
    pageChanged(state.pages.get(p.id), p);
    state.pages.set(p.id, p);
  }
  for (const o of outbox) state.outbox.set(o.id, o);
  state.me = me ?? "";
  state.recent = recentList.open(recent ?? []);
  state.opened = new Set(openedIds.open(opened ?? [...state.recent.map((r) => r.id), ...state.mine]));
  state.unseen = new Set(unseen ?? []);
  // ピン留めは以前は全員共通だった。使っていた端末では、見えていたピンを自分の分として引き継ぐ
  pins.seed(pages.filter((p) => p.pinned).map((p) => p.id));
  state.firstSyncDone = pages.length > 0;
  // 手元のデータで先に描く。サーバーとの確認は裏で進める
  state.ready = true;
  if (state.outbox.size) state.saveState = "pending";
  notify();
  recoverUploads();
  indexDocs(pages.map(toSearchDoc));

  remote = await remoteP;
  let email: string | null = null;
  try {
    email = await remote.init();
  } catch (e) {
    state.error = errorText(e);
    notify();
  }
  if (!email) {
    state.needLogin = true;
    notify();
    return;
  }
  if (email !== state.me) {
    state.me = email;
    idb.kvSet("me", email);
  }
  notify();
  await pull();
  readsChanged();
  remote.relay?.connect({
    onChanged: pullChange,
    onReads: () => readsChanged(),
    onPresence: (pageId, editors) => {
      state.presence.set(pageId, editors);
      notify();
    },
    onPresencePing: (pageId, email, at) => {
      if (email === state.me) return;
      const list = (state.presence.get(pageId) ?? []).filter((x) => x.email !== email);
      list.push({ email, at });
      state.presence.set(pageId, list);
      notify();
    },
  });
  if (state.outbox.size) scheduleFlush(0);
  addEventListener("focus", () => void pull());
  addEventListener("online", () => {
    void pull();
    scheduleFlush(0);
  });
  setInterval(() => document.visibilityState === "visible" && void pull(), POLL_MS);
}

export async function login(name?: string) {
  remote = remote ?? (await remoteP);
  await remote.login(name);
}

// ---- 取り込み ----
let pulling: Promise<void> | null = null;
/** 取り込みの最中に「変わった」の合図が来た。その分は今の返事に入っていないかもしれないので、続けてもう一度取りに行く */
let pullAgain = false;
/** 取り込みの最中に、ここから保存し終えたページ */
const savedMeanwhile = new Set<string>();
function pullChange() {
  if (pulling) pullAgain = true;
  else void pull();
}
export function pull(): Promise<void> {
  if (!remote || state.needLogin) return Promise.resolve();
  if (pulling) return pulling;
  savedMeanwhile.clear();
  pulling = (async () => {
    state.syncing = true;
    notify();
    try {
      const { changed, removed, reset } = await remote.pull();
      applyRemote(changed, reset ? [...removed, ...reconcile(changed, reset.at)] : removed, { reset: !!reset });
      state.firstSyncDone = true;
      state.error = "";
    } catch (e) {
      if (navigator.onLine) state.error = "サーバーと同期できません。" + errorText(e);
    } finally {
      state.syncing = false;
      pulling = null;
      notify();
      if (pullAgain) {
        pullAgain = false;
        void pull();
      }
    }
  })();
  return pulling;
}

/**
 * サーバーのデータがバックアップから戻された時に、手元だけにあるページを片付ける。
 * バックアップより後に書かれたページは送り直して助け、それより前からあるもの（消えたはずのページ）は手元からも消す。
 * 両方にあるページはサーバーの版に合わせる。返り値は手元から消すページ
 */
function reconcile(changed: Page[], at: number | null): string[] {
  const there = new Set(changed.map((p) => p.id));
  const gone: string[] = [];
  for (const o of [...state.outbox.values()]) {
    // 前の系譜の版番号で上書きしないよう、必ず競合として統合させる
    if (there.has(o.id) && !o.conflict) putOutbox({ ...o, baseEtag: "" });
  }
  if (at === null) return gone;
  let rescued = 0;
  for (const p of [...state.pages.values()]) {
    if (there.has(p.id) || state.outbox.has(p.id)) continue;
    if (p.updatedAt <= at) gone.push(p.id);
    else {
      putPage({ ...p, etag: null, itemId: null });
      putOutbox({ id: p.id, baseEtag: null, baseTitle: "", baseBody: "", savedTitle: null, rev: 1 });
      rescued++;
    }
  }
  if (rescued) {
    scheduleFlush(0);
    appToast(`サーバーがバックアップから戻されたため、この端末に残っていた${rescued}ページを送り直します`);
  }
  return gone;
}

function applyRemote(changed: Page[], removed: string[], opts: { quiet?: boolean; reset?: boolean } = {}) {
  const indexed: Page[] = [];
  const people = changed.length ? peopleOf([...state.pages.values(), ...changed], state.me) : [];
  for (const p of changed) {
    const local = state.pages.get(p.id);
    // 版の番号が同じでも、サーバーのデータが入れ替わった時は中身が違うことがある
    if (local && local.etag === p.etag && !(opts.reset && (local.body !== p.body || local.title !== p.title || local.folder !== p.folder))) continue;
    // 保存と行き違いに届いた、保存する前の版。後から来るもっと新しい版を待つ
    if (!opts.reset && savedMeanwhile.has(p.id) && Number(p.etag) < Number(local?.etag)) continue;
    if (state.outbox.has(p.id)) continue; // 自分の未送信の編集を優先。送信時に統合する
    if (p.updatedBy && p.updatedBy !== state.me && local?.body !== p.body) {
      // 初回の全件取得と、ゴミ箱から戻した時は知らせない
      if (!opts.quiet && !opts.reset && (local || state.firstSyncDone)) noticeChange(local, p, people);
      if (local && state.opened.has(p.id) && !watchingLive(p.id)) keepSeen(local);
    }
    putPage(p);
    indexed.push(p);
    emitPage(p, true);
  }
  for (const id of removed) {
    const local = state.pages.get(id);
    if (!local || state.outbox.has(id)) continue;
    pageChanged(local, undefined);
    state.pages.delete(id);
    idb.del("pages", id);
    dropSeen(id);
    emitPage(local, true);
  }
  indexDocs(indexed.map(toSearchDoc));
  removeDocs(removed);
  notify();
}

// ---- 自分だけの記録（この端末だけ。タブどうしで分け合う） ----
const withId = (id: string) => (ids: string[]) => (ids.includes(id) ? ids : [...ids, id]);
const mineIds = personalValue<string[]>("mine", [], (v) => void (state.mine = new Set(v)));
const openedIds = personalValue<string[]>("opened", [], (v) => void (state.opened = new Set(v)));
const recentList = personalValue<typeof state.recent>("recent", [], (v) => {
  state.recent = v;
  notify();
});
const noticeList = personalValue<Notice[]>("notices", [], (v) => {
  state.notices = v;
  notify();
});

// ---- 自分だけの印: ピン留め・見守り（この端末だけ） ----
export const pins = personalSet("pins", () => notify());
const watching = personalSet("watching", () => notify());
/** 自分が書いたページだが、お知らせを止めたもの */
const muted = personalSet("muted", () => notify());
/** 更新のお知らせが届くページか。自分が書いたページと、見守ると決めたページ */
export const isWatched = (id: string) => watching.has(id) || (state.mine.has(id) && !muted.has(id));
export function setWatched(id: string, on: boolean) {
  watching.set(id, on);
  muted.set(id, !on);
}

// ---- お知らせ: 見守っているページの更新と、@名前 で呼ばれた時 ----
const MAX_NOTICES = 50;
function noticeChange(before: Page | undefined, p: Page, people: string[]) {
  const old = mentionLines(before?.body ?? "", state.me, people);
  const now = mentionLines(p.body, state.me, people);
  const unread = state.notices.find((n) => n.pageId === p.id && !n.read);
  const base: Notice = { pageId: p.id, by: p.updatedBy, at: p.updatedAt, read: false };
  if (now.length > old.length) {
    // 打っている途中の保存でも届くので、数が増えた時だけ「呼ばれた」とみなす
    addNotice({ ...base, kind: "mention", line: now.find((l) => !old.includes(l)) ?? now[0] });
  } else if (unread?.kind === "mention") {
    // 呼ばれたお知らせが未読のうちは、ただの更新で上書きしない。その行の続きが書かれたら追いかける
    if (now.length && !now.includes(unread.line ?? "")) addNotice({ ...unread, line: now.find((l) => !old.includes(l)) ?? now[0] });
  } else if (before && isWatched(p.id)) addNotice(base);
}
function addNotice(n: Notice) {
  state.notices = noticeList.update((now) => {
    // 同じ変更は、開いているどのタブにも届く。別のタブでもう読んだものを、未読に戻さない
    if (now.some((x) => x.pageId === n.pageId && x.read && x.at >= n.at)) return now;
    // 同じページの未読があれば1件にまとめる
    return [n, ...now.filter((x) => !(x.pageId === n.pageId && !x.read))].slice(0, MAX_NOTICES);
  });
}

// ---- 前に見た時からの変更 ----
// 開いたことのあるページが見ていない間に変わったら、変わる前の本文を1つだけ控える。次に見た時に比べて消す
const LIVE_AFTER = 5000;
let viewing: { id: string; since: number } | null = null;
const seenBodies = new Map<string, string>();
/** 画面に出して見ているページ。タブが裏にある間は null にする */
export function setViewing(id: string | null) {
  if (viewing?.id === id) return;
  viewing = id ? { id, since: Date.now() } : null;
  if (!id || state.opened.has(id)) return;
  state.opened = new Set(openedIds.update(withId(id)));
}
/** 目の前で変わったか。開いた直後に届く分は、見ていない間の変更なので含めない */
const watchingLive = (id: string) => viewing?.id === id && Date.now() - viewing.since > LIVE_AFTER;
function keepSeen(before: Page) {
  if (state.unseen.has(before.id)) return; // もっと前に見た時の本文がある
  state.unseen.add(before.id);
  seenBodies.set(before.id, before.body);
  idb.kvSet(`seen:${before.id}`, before.body);
  idb.kvSet("unseen", [...state.unseen]);
}
function dropSeen(id: string) {
  if (!state.unseen.delete(id)) return;
  seenBodies.delete(id);
  idb.del("kv", `seen:${id}`);
  idb.kvSet("unseen", [...state.unseen]);
}
/** 前に見た時の本文を取り出す（見たことにする）。見ていない間に変わっていなければ null */
export async function takeSeen(id: string): Promise<string | null> {
  if (!state.unseen.has(id)) return null;
  const body = seenBodies.get(id) ?? (await idb.kvGet<string>(`seen:${id}`)) ?? null;
  dropSeen(id);
  return body;
}

// ---- やること ----
/** ほかのページのチェックを付け外しする。ほかの人が行を書き換えていて見つからなければ false */
export function checkTask(pageId: string, task: Task, done: boolean) {
  const p = state.pages.get(pageId);
  const body = p ? setRunTask(p.body, task, done, state.me) : null;
  if (body === null) return false;
  editPage(pageId, { body }, { auto: true });
  return true;
}
export const people = () => peopleOf(state.pages.values(), state.me);
export function markNoticesRead(pageId?: string) {
  if (!state.notices.some((n) => !n.read && (!pageId || n.pageId === pageId))) return;
  state.notices = noticeList.update((now) => now.map((n) => (!pageId || n.pageId === pageId ? { ...n, read: true } : n)));
  notify();
}
export const unreadCount = () => state.notices.filter((n) => !n.read && state.pages.has(n.pageId)).length;
export function rememberMine(id: string) {
  markMine(id);
}
function markMine(id: string) {
  if (state.mine.has(id)) return;
  state.mine = new Set(mineIds.update(withId(id)));
}

// ---- リンク ----
/** このページへのリンクを含むページと、その行。リンクは [タイトル](/p/ID) の形 */
export function backlinksOf(id: string) {
  const needle = `/p/${id}`;
  const out: { page: Page; line: string }[] = [];
  for (const p of state.pages.values()) {
    if (p.id === id) continue;
    const at = p.body.indexOf(needle);
    if (at < 0) continue;
    const start = p.body.lastIndexOf("\n", at) + 1;
    const end = p.body.indexOf("\n", at);
    out.push({ page: p, line: p.body.slice(start, end < 0 ? undefined : end) });
  }
  return out.sort((a, b) => b.page.updatedAt - a.page.updatedAt);
}
/** リンクはしていないが、タイトルが本文に出てくるページ（2文字以下のタイトルは誤検出が多いので見ない） */
export function mentionsOf(page: Page, linked: Set<string>) {
  const t = page.title.trim();
  if (t.length < 3) return [];
  const out: Page[] = [];
  for (const p of state.pages.values()) if (p.id !== page.id && !linked.has(p.id) && p.body.includes(t)) out.push(p);
  return out.slice(0, 20);
}

// ---- 名前を変えたら、他のページのリンクの表示名も追従させる ----
// リンクの中身は [表示名](/p/ID) で ID を指すので切れることはない。表示名が古いままになるのを直す。
// 打っている途中で何度も書き換えないよう、名前の入力が1.5秒止まってから1回だけ行う。
const renames = new Map<string, { from: string; timer: ReturnType<typeof setTimeout> }>();
function scheduleRenameFollow(id: string, before: string) {
  const r = renames.get(id);
  if (r) clearTimeout(r.timer);
  const from = r?.from ?? before;
  renames.set(id, { from, timer: setTimeout(() => followRename(id, from), 1500) });
}
function followRename(id: string, from: string) {
  renames.delete(id);
  const p = state.pages.get(id);
  if (!p || p.title === from) return;
  let n = 0;
  for (const other of [...state.pages.values()]) {
    if (other.id === id || !other.body.includes(`/p/${id}`)) continue;
    const body = renameLinks(other.body, id, from, p.title);
    if (body !== other.body) {
      editPage(other.id, { body }, { auto: true });
      emitPage(state.pages.get(other.id)!, true); // 開いている画面にも反映
      n++;
    }
  }
  if (n) appToast(`${n}ページのリンクを新しい名前に書き換えました`, 3000);
}

// ---- テンプレート: 「テンプレート」フォルダのページ ----
export const TEMPLATE_FOLDER = "テンプレート";
export const templates = () => [...state.pages.values()].filter((p) => p.folder === TEMPLATE_FOLDER).sort((a, b) => byText(a.title, b.title));
/** {{日付}} {{時刻}} {{名前}} {{タイトル}} を埋める */
export function fillTemplate(body: string, title: string, now = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const time = `${p(now.getHours())}:${p(now.getMinutes())}`;
  return body.replace(/\{\{\s*(日付|時刻|名前|タイトル)\s*\}\}/g, (_m, k: string) => (k === "日付" ? date : k === "時刻" ? time : k === "名前" ? state.me : title));
}

// ---- ワークスペース ----
/** ワークスペースの名前を変える（＝配下のページの置き場所を書き換える）。入れ子も一緒に移る。変えたページ数を返す */
export function renameWorkspace(from: string, to: string) {
  let n = 0;
  for (const p of [...state.pages.values()]) {
    const next = movedFolder(p.folder, from, to);
    if (next === undefined || next === p.folder) continue;
    editPage(p.id, { folder: next }, { auto: true });
    n++;
  }
  return n;
}

/** ワークスペースを削除し、配下のページを一段上へ移す。削除したページ数ではなく移したページ数を返す */
export function deleteWorkspace(ws: string) {
  const before = new Map<string, string | null>();
  let n = 0;
  for (const p of [...state.pages.values()]) {
    const next = folderAfterWorkspaceDeletion(p.folder, ws);
    if (next === undefined || next === p.folder) continue;
    before.set(p.id, p.folder);
    editPage(p.id, { folder: next }, { auto: true });
    n++;
  }
  if (n) {
    recordUndo({
      undo: () => {
        for (const [id, folder] of before) editPage(id, { folder }, { auto: true });
      },
      redo: () => {
        for (const [id] of before) {
          const p = state.pages.get(id);
          if (!p) continue;
          const next = folderAfterWorkspaceDeletion(p.folder, ws);
          if (next !== undefined && next !== p.folder) editPage(id, { folder: next }, { auto: true });
        }
      },
    });
  }
  return n;
}

// ---- 編集中の合図 ----
let lastPresence: { id: string; editing: () => boolean } | null = null;
export function watchPresence(pageId: string, editing: () => boolean) {
  lastPresence = { id: pageId, editing };
  remote?.relay?.presence(pageId, editing());
  const t = setInterval(() => remote?.relay?.presence(pageId, editing()), 20_000);
  return () => {
    clearInterval(t);
    if (lastPresence?.id === pageId) lastPresence = null;
  };
}
export function pingEditing(pageId: string) {
  remote?.relay?.presence(pageId, true);
}
export function editorsOf(pageId: string) {
  const now = Date.now();
  return (state.presence.get(pageId) ?? []).filter((p) => now - p.at < 60_000 && p.email !== state.me);
}

// ---- 編集 ----
export function createPage(init: Partial<Pick<Page, "id" | "title" | "body" | "folder" | "createdAt">> = {}): Page {
  const now = Date.now();
  const p: Page = {
    id: init.id ?? ulid(),
    title: init.title ?? "",
    body: init.body ?? "",
    folder: normalizeWorkspace(init.folder),
    pinned: false,
    etag: null,
    itemId: null,
    updatedBy: state.me,
    createdAt: init.createdAt ?? now,
    updatedAt: now,
  };
  putPage(p);
  markMine(p.id);
  putOutbox({ id: p.id, baseEtag: null, baseTitle: "", baseBody: "", savedTitle: null, rev: 1 });
  state.saveState = "pending";
  indexDocs([toSearchDoc(p)]);
  notify();
  scheduleFlush();
  return p;
}

/** 複数ページを複製して、指定ディレクトリへペーストする。元ページは変更しない */
export function copyPages(ids: Iterable<string>, folder: string | null): Page[] {
  const copies: Page[] = [];
  for (const id of ids) {
    const page = state.pages.get(id);
    if (!page) continue;
    copies.push(createPage({
      title: `${page.title} のコピー`,
      body: page.body,
      folder,
    }));
  }
  if (copies.length) {
    const snapshots = copies.map((p) => ({ title: p.title, body: p.body, folder: p.folder }));
    let copiedIds = copies.map((p) => p.id);
    recordUndo({
      undo: async () => {
        await Promise.all(copiedIds.map((id) => deletePage(id)));
        copiedIds = [];
      },
      redo: () => {
        copiedIds = snapshots.map((p) => createPage(p).id);
      },
    });
  }
  return copies;
}

/** 選んだページをまとめて移す。動いたページ数を返す */
export function movePages(ids: Iterable<string>, folder: string | null): number {
  const before = new Map<string, string | null>();
  for (const id of ids) {
    const p = state.pages.get(id);
    if (!p || p.folder === folder) continue;
    before.set(id, p.folder);
    editPage(id, { folder });
  }
  if (before.size)
    recordUndo({
      undo: () => before.forEach((f, id) => editPage(id, { folder: f })),
      redo: () => before.forEach((_, id) => editPage(id, { folder })),
    });
  return before.size;
}

export function editPage(id: string, patch: Partial<Pick<Page, "title" | "body" | "folder">>, opts: { auto?: boolean } = {}) {
  const cur = state.pages.get(id);
  if (!cur) return;
  if (patch.title !== undefined && patch.title !== cur.title) scheduleRenameFollow(id, cur.title);
  if (patch.folder !== undefined) patch = { ...patch, folder: normalizeWorkspace(patch.folder) };
  const next: Page = { ...cur, ...patch, updatedAt: Date.now(), updatedBy: state.me };
  putPage(next);
  if (!opts.auto && (patch.body !== undefined || patch.title !== undefined)) markMine(id);
  const o = state.outbox.get(id);
  const auto = !!opts.auto && (!o || !!o.auto);
  putOutbox(
    o
      ? { ...o, rev: o.rev + 1, auto, error: undefined }
      : { id, baseEtag: cur.etag, baseTitle: cur.title, baseBody: cur.body, baseFolder: cur.folder, savedTitle: cur.title, rev: 1, auto },
  );
  state.saveState = "pending";
  indexSoon(next);
  notify();
  scheduleFlush();
}

const indexQueue = new Set<string>();
let indexTimer: ReturnType<typeof setTimeout> | null = null;
function indexSoon(p: Page) {
  indexQueue.add(p.id);
  if (indexTimer) return;
  indexTimer = setTimeout(() => {
    indexTimer = null;
    // 待っている間に消えたり、他の人の版に替わったりしていることがある
    indexDocs([...indexQueue].flatMap((id) => state.pages.get(id) ?? []).map(toSearchDoc));
    indexQueue.clear();
  }, 400);
}

// ---- 送信 ----
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let failingSince = 0;

export function scheduleFlush(delay = SAVE_DELAY) {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flushOutbox(), delay);
}

/** Ctrl/Cmd+S。自動保存を待たずに今すぐ送る */
export function saveNow() {
  if ([...state.outbox.values()].some((o) => !o.conflict)) scheduleFlush(0);
}

async function flushOutbox() {
  flushTimer = null;
  if (!remote || state.needLogin) return;
  if (flushing) return scheduleFlush();
  flushing = true;
  let retry = false;
  let failed = false;
  try {
    for (const { id } of [...state.outbox.values()]) {
      const item = state.outbox.get(id);
      if (!item || item.conflict || item.error) continue;
      const page = state.pages.get(id);
      if (!page && !item.trash) {
        dropOutbox(id);
        continue;
      }
      // 添付のアップロード中（仮の blob: URL が残っている）は、終わるまで送らない
      if (page && isUploading(page.body)) {
        retry = true;
        continue;
      }
      try {
        if (item.trash) await sendTrash(item, item.trash);
        else await sendOne(item, page!);
      } catch (e) {
        // 1ページの失敗で、後ろに並んでいる他のページまで止めない
        if (e instanceof ServerError && e.status < 500) {
          const now = state.outbox.get(id);
          // 送っている間に書き直していたら、その分でもう一度送る
          if (now && now.rev === item.rev) putOutbox({ ...now, error: rejected(e) });
          continue;
        }
        retry = failed = true;
        const now = state.outbox.get(id);
        if (now && page && !now.trash) putOutbox({ ...now, lost: [now.lost?.[0] ?? page, page].map(({ title, body }) => ({ title, body })) });
        if (!(e instanceof ServerError)) break; // つながらない。残りも同じなので後でまとめて送る
      }
    }
  } finally {
    flushing = false;
  }
  failingSince = failed ? failingSince || Date.now() : 0;
  const items = [...state.outbox.values()];
  if (!items.length) state.saveState = "saved";
  else if (items.some((o) => o.conflict || o.error)) state.saveState = "error";
  else if (failingSince && Date.now() - failingSince > 30_000) state.saveState = navigator.onLine ? "error" : "offline";
  notify();
  if (retry || items.some((o) => !o.conflict && !o.error)) scheduleFlush(failingSince ? 5000 : SAVE_DELAY);
}

const rejected = (e: ServerError) => (e.status === 413 ? "ページが大きすぎて保存できません（約200万文字まで）。いくつかのページに分けてください" : `サーバーが受け付けませんでした（${e.status}）`);

async function sendOne(item: OutboxItem, page: Page) {
  const sentRev = item.rev;
  const res = await remote.save(page, item.baseEtag, item.savedTitle, item.keep);
  const latest = state.pages.get(item.id);
  const now = state.outbox.get(item.id);
  if (res.ok) {
    if (pulling) savedMeanwhile.add(item.id);
    if (latest) putPage({ ...latest, etag: res.etag, itemId: res.itemId });
    // 初めての保存を送っている間に消された。届いてしまったので、サーバーからも消す
    if (!latest && !now) putOutbox(trashItem({ ...page, etag: res.etag, itemId: res.itemId }));
    else if (now?.trash) putOutbox({ ...now, baseEtag: res.etag, trash: { page: { ...now.trash.page, itemId: res.itemId }, edited: now.rev !== sentRev } });
    else if (now && now.rev === sentRev) dropOutbox(item.id);
    else if (now) putOutbox({ ...now, baseEtag: res.etag, baseTitle: page.title, baseBody: page.body, baseFolder: page.folder, lost: undefined, keep: item.keep ? undefined : now.keep, savedTitle: page.title });
    remote.relay?.changed(item.id);
    return;
  }
  if (!latest || !now || now.trash) return; // 送っている間にここでも消した
  if (!res.current) {
    if (now.auto) {
      // 他の人が消したページで、自分は何も書いていない。消えたままにする
      dropOutbox(item.id);
      forgetPage(latest);
      emitPage(latest, true);
      return;
    }
    // 他の人が消したページに書いていた。書いた内容を失わないよう、版なしで送り直して元に戻す
    putPage({ ...latest, etag: null, itemId: null });
    putOutbox({ ...now, baseEtag: null, baseTitle: "", baseBody: "", savedTitle: null });
    appToast(`「${latest.title || "無題"}」は他の人が削除しましたが、書いた内容を残すため元に戻しました`);
    return;
  }
  await resolveConflict(now, latest, res.current);
}

const appToast = (text: string, ms = 6000) => window.dispatchEvent(new CustomEvent("app-toast", { detail: { text, ms } }));

const trashItem = (page: Page, edit?: OutboxItem): OutboxItem => ({
  id: page.id,
  baseEtag: page.etag,
  baseTitle: page.title,
  baseBody: page.body,
  savedTitle: page.title,
  ...edit,
  conflict: undefined,
  error: undefined,
  rev: (edit?.rev ?? 0) + 1,
  trash: { page, edited: !!edit },
});

/** 削除を届ける。消す前の編集が残っていれば先に保存して、ゴミ箱から戻した時に最後の内容が出るようにする */
async function sendTrash(item: OutboxItem, { page, edited }: { page: Page; edited: boolean }) {
  // 競合や大きすぎて保存できない時は、サーバーにある版のまま消す
  if (edited && !page.body.includes("](blob:")) {
    await remote.save(page, item.baseEtag, item.savedTitle).catch((e) => {
      if (!(e instanceof ServerError) || e.status >= 500) throw e;
    });
  }
  await remote.trash(page);
  if (state.outbox.get(item.id)?.trash) dropOutbox(item.id);
  remote.relay?.changed(item.id);
}

function forgetPage(page: Page) {
  pageChanged(page, undefined);
  state.pages.delete(page.id);
  idb.del("pages", page.id);
  dropSeen(page.id);
  removeDocs([page.id]);
}

// ---- 保存できていないページ ----
export type Unsaved = { id: string; title: string; reason: string; canOpen: boolean; stuck: boolean };
/** まだサーバーに届いていないページと、その理由。stuck は放っておいても送られないもの */
export function unsavedPages(): Unsaved[] {
  return [...state.outbox.values()].map((o) => {
    const page = state.pages.get(o.id) ?? o.trash?.page;
    const reason = o.conflict
      ? `${o.conflict.updatedBy.split("@")[0]}さんの変更とぶつかっています。開いてどちらを残すか選んでください`
      : o.error
        ? o.error
        : failingSince
          ? `サーバーにつながりません。つながると自動で${o.trash ? "削除を" : ""}送ります`
          : o.trash
            ? "削除を送信中"
            : page && isUploading(page.body)
              ? "添付をアップロード中"
              : "送信中";
    return { id: o.id, title: page?.title.trim() || "無題", reason, canOpen: !o.trash, stuck: !!(o.conflict || o.error) };
  });
}
/** 受け付けられなかった分も含めて、今すぐ送り直す */
export function retrySave() {
  for (const o of [...state.outbox.values()]) if (o.error) putOutbox({ ...o, error: undefined });
  notify();
  scheduleFlush(0);
}

// ---- 添付のアップロード ----
/** 本文の一部を置き換える。アップロードが終わる前に別のページへ移っていても、元のページに反映する */
export function replaceInPage(id: string, from: string, to: string) {
  const p = state.pages.get(id);
  const at = p ? p.body.indexOf(from) : -1;
  if (!p || at < 0) return;
  editPage(id, { body: p.body.slice(0, at) + to + p.body.slice(at + from.length) });
  emitPage(state.pages.get(id)!, true); // もう一度開いている画面にも反映
}
/** 前回アップロードの途中で閉じたページ。仮の URL はもう使えないので、失敗と分かる印に替えて保存できるようにする */
function recoverUploads() {
  for (const o of [...state.outbox.values()]) {
    const p = state.pages.get(o.id);
    const body = p && !o.conflict ? abandonUploads(p.body) : null;
    if (body && body !== p!.body) editPage(o.id, { body }, { auto: o.auto });
  }
}

/** eTag 不一致: まず行単位の 3-way merge。重ならなければ黙って統合して再送する */
async function resolveConflict(item: OutboxItem, page: Page, theirs: Page) {
  // 返事が届かなかっただけで、サーバーにあるのは自分が送った版。そこからの続きとして扱う
  const arrived = item.lost?.some((l) => l.title === theirs.title && l.body === theirs.body);
  const body = arrived ? page.body : merge3(item.baseBody, page.body, theirs.body);
  const title = arrived || page.title !== item.baseTitle ? page.title : theirs.title;
  const folder = item.baseFolder !== undefined && page.folder === item.baseFolder ? theirs.folder : page.folder;
  if (body !== null) {
    const merged: Page = { ...page, title, body, folder, etag: theirs.etag, itemId: theirs.itemId };
    putPage(merged);
    putOutbox({ ...item, baseEtag: theirs.etag, baseTitle: theirs.title, baseBody: theirs.body, baseFolder: theirs.folder, lost: undefined, savedTitle: theirs.title, rev: item.rev + 1 });
    emitPage(merged, true);
    indexSoon(merged);
  } else if (item.auto) {
    // 本人は書いていない（リンク名の追従・一覧でのチェックなど）ので、選ばせずに相手の版を使う。こちらの版は履歴に残す
    await remote.keepVersion?.(page);
    if (state.outbox.get(item.id)?.rev !== item.rev) return; // 待っている間に書き始めた。送り直して、改めて比べる
    const back: Page = { ...theirs, folder };
    putPage(back);
    if (folder === theirs.folder) dropOutbox(item.id);
    else putOutbox({ id: item.id, baseEtag: theirs.etag, baseTitle: theirs.title, baseBody: theirs.body, baseFolder: theirs.folder, savedTitle: theirs.title, rev: item.rev + 1, auto: true });
    emitPage(back, true);
    indexSoon(back);
    appToast(`「${theirs.title || "無題"}」は${theirs.updatedBy.split("@")[0]}さんが同じ行を書き換えたため、そちらを残しました（こちらの変更は履歴にあります）`);
  } else {
    putOutbox({ ...item, conflict: theirs });
  }
  notify();
}

/**
 * 同じ行がぶつかった時の選択。どちらを選んでも負けた側も履歴に残る。
 * 「相手の版」を選んだ時は、自分の版を一度保存してから相手の版で上書きし、両方を履歴に残す。
 */
export async function chooseVersion(id: string, which: "mine" | "theirs") {
  const item = state.outbox.get(id);
  const page = state.pages.get(id);
  if (!item?.conflict || !page) return;
  let theirs = item.conflict;
  if (which === "mine") {
    putOutbox({ id, baseEtag: theirs.etag, baseTitle: theirs.title, baseBody: theirs.body, baseFolder: theirs.folder, savedTitle: theirs.title, rev: item.rev + 1 });
    putPage({ ...page, folder: item.baseFolder !== undefined && page.folder === item.baseFolder ? theirs.folder : page.folder, etag: theirs.etag, itemId: theirs.itemId });
    scheduleFlush(0);
  } else {
    let r: SaveResult | null = null;
    try {
      r = await remote.save({ ...page, itemId: theirs.itemId }, theirs.etag, theirs.title);
      // 選んでいる間に、また書き換えられていたら新しい方に合わせる
      for (let i = 0; i < 3 && !r.ok; i++) {
        theirs = r.current ?? { ...theirs, etag: null };
        r = await remote.save({ ...page, itemId: theirs.itemId }, theirs.etag, theirs.title);
      }
    } catch (e) {
      // 自分の版を履歴に残せないうちは、捨てずに選び直してもらう（大きすぎて受け付けられない時だけは残せない）
      if (!(e instanceof ServerError) || e.status >= 500) return appToast(`まだ選べませんでした。${errorText(e)}`);
    }
    const back: Page = { ...theirs, etag: r && r.ok ? r.etag : theirs.etag };
    putPage(back);
    if (r && r.ok) putOutbox({ id, baseEtag: r.etag, baseTitle: page.title, baseBody: page.body, baseFolder: page.folder, savedTitle: page.title, rev: 1, keep: true });
    else dropOutbox(id);
    emitPage(back, true);
    indexSoon(back);
    scheduleFlush(0);
  }
  notify();
}

export async function deletePage(id: string) {
  const page = state.pages.get(id);
  if (!page) return;
  const edit = state.outbox.get(id);
  forgetPage(page);
  // まだ一度も保存していないページは、送らなければ済む（送っている最中だった分は sendOne が後始末する）
  if (!page.itemId) dropOutbox(id);
  else putOutbox(trashItem(page, edit));
  notify();
  if (!page.itemId) return;
  state.saveState = "pending";
  await flushOutbox();
}

export async function restorePage(itemId: string): Promise<string | null> {
  while (flushing) await new Promise((r) => setTimeout(r, 50)); // 削除を送っている最中なら、済むまで待つ
  // 削除がまだ届いていなければ、送るのをやめて手元で戻す
  const queued = [...state.outbox.values()].find((o) => o.trash?.page.itemId === itemId);
  if (queued?.trash) {
    const { page, edited } = queued.trash;
    putPage(page);
    if (edited) putOutbox({ ...queued, trash: undefined, rev: queued.rev + 1 });
    else dropOutbox(page.id);
    indexDocs([toSearchDoc(page)]);
    notify();
    scheduleFlush(0);
    return page.id;
  }
  const p = await remote.restore(itemId);
  if (!p) return null;
  if (state.outbox.get(p.id)?.trash) dropOutbox(p.id);
  applyRemote([p], [], { quiet: true });
  remote.relay?.changed(p.id);
  return p.id;
}

export const listTrash = () => remoteP.then((r) => r.listTrash());
export const purgePage = (itemId: string) => remoteP.then((r) => r.purge(itemId));
export const pageFiles = (p: Page) => remoteP.then((r) => r.files?.(p) ?? []);
/** 添付を完全に消し、このページの本文のリンクを「消した」と分かる文字にする */
export async function removeFile(id: string, name: string) {
  await (await remoteP).removeFile?.(name);
  const p = state.pages.get(id);
  const body = p && withoutFile(p.body, name);
  if (!p || body === p.body) return;
  editPage(id, { body });
  emitPage(state.pages.get(id)!, true); // 開いている画面にも反映
}
/** すでに使われている名前（ページを書いたことのある人）。つながらなければ空 */
export const usedNames = () => remoteP.then((r) => r.names?.() ?? []).catch(() => [] as string[]);
export const serverStatus = () => remoteP.then((r) => r.status?.() ?? null);
export const listVersions = (p: Page) => remoteP.then((r) => r.versions(p));
export const versionContent = (p: Page, vid: string) => remoteP.then((r) => r.versionContent(p, vid));
export const uploadFile = (file: Blob, name: string) => remoteP.then((r) => r.upload(file, name));
export const fileUrl = (rel: string) => remoteP.then((r) => r.fileUrl(rel));

/** 履歴から戻す。今の版は履歴に残る */
export function restoreFromHistory(id: string, title: string, body: string) {
  editPage(id, { title, body });
  const o = state.outbox.get(id);
  if (o) putOutbox({ ...o, keep: true });
  scheduleFlush(0);
}

// ---- 最近開いた・トグル状態（人ごと・この端末だけ） ----
export function touchRecent(id: string) {
  state.recent = recentList.update((now) => [{ id, at: Date.now() }, ...now.filter((r) => r.id !== id)].slice(0, 50));
}

/** キーは summary の文字＋何個目か。配列は以前の形式（通し番号）で、エディタが読み替える */
type SavedToggles = Record<string, boolean> | (boolean | null)[];
const toggleCache = new Map<string, SavedToggles>();
export async function loadToggles(pageId: string): Promise<SavedToggles> {
  if (toggleCache.has(pageId)) return toggleCache.get(pageId)!;
  const v = (await idb.kvGet<SavedToggles>(`toggle:${pageId}`)) ?? {};
  toggleCache.set(pageId, v);
  return v;
}
export function saveToggles(pageId: string, open: Record<string, boolean>) {
  toggleCache.set(pageId, open);
  idb.kvSet(`toggle:${pageId}`, open);
}
