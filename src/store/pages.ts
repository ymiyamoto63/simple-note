import { normalizeWorkspace } from "../../shared/frontmatter";
import type { Page } from "../../shared/types";
import { byText } from "../../shared/collate";
import { ulid } from "../../shared/ulid";
import { abandonUploads } from "../features/files/domain/uploads";
import { setRunTask } from "../features/runs/domain/runs";
import type { Task } from "../../shared/tasks";
import { renameLinks } from "../note/links";
import { type Spot, byPlace, reorder } from "../note/workspace";
import { peopleOf } from "../../shared/people";
import { indexSoon, toSearchDoc } from "./indexing";
import { changeKept } from "./kept";
import { markMine } from "./mine";
import { indexDocs } from "./search";
import { scheduleFlush } from "./send";
import { appToast, emitPage, notify, putOutbox, putPage, state, writers } from "./state";
import { deletePage } from "./trash";
import { recordUndo } from "./undo";

/** ほかのページのチェックを付け外しする。ほかの人が行を書き換えていて見つからなければ false */
export function checkTask(pageId: string, task: Task, done: boolean) {
  const p = state.pages.get(pageId);
  const body = p ? setRunTask(p.body, task, done, state.me) : null;
  if (body === null) return false;
  editPage(pageId, { body }, { auto: true });
  return true;
}

/** 画面の一覧から、ページの本文を1か所だけ書き換える。返すのは元へ戻す関数で、その後に本文が変わっていたら戻さず false */
export function reviseBody(id: string, body: string, opts: { auto?: boolean } = {}): () => boolean {
  const before = state.pages.get(id)?.body;
  editPage(id, { body }, opts);
  return () => {
    if (before === undefined || state.pages.get(id)?.body !== body) return false;
    editPage(id, { body: before }, opts);
    return true;
  };
}

export const people = () => peopleOf(writers(), state.me);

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
      const next = editPage(other.id, { body }, { auto: true });
      if (next) emitPage(next, true); // 開いている画面にも反映
      n++;
    }
  }
  if (n) appToast(`${n}ページのリンクを新しい名前に書き換えました`, 3000);
}

export function createPage(init: Partial<Pick<Page, "id" | "title" | "body" | "folder" | "createdAt">> = {}): Page {
  const now = Date.now();
  const p: Page = {
    id: init.id ?? ulid(),
    title: init.title ?? "",
    body: init.body ?? "",
    folder: normalizeWorkspace(init.folder),
    pinned: false,
    etag: null,
    updatedBy: state.me,
    createdAt: init.createdAt ?? now,
    updatedAt: now,
  };
  putPage(p);
  if (p.folder) changeKept([p.folder]);
  markMine(p.id);
  putOutbox({ id: p.id, baseEtag: null, baseTitle: "", baseBody: "", rev: 1 });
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

type Place = Pick<Page, "folder" | "position">;

/** 置き場所と位置をまとめて変える。取り消しとやり直しもできる。並べ替えただけのページは、だれかが消していたら消えたままにする */
function setPlaces(next: Map<string, Place>) {
  const before = new Map<string, Place>();
  for (const id of next.keys()) {
    const p = state.pages.get(id);
    if (p) before.set(id, { folder: p.folder, position: p.position ?? null });
  }
  const apply = (places: Map<string, Place>) => {
    for (const [id, { folder, position }] of places) {
      const p = state.pages.get(id);
      if (!p) continue;
      if (p.folder === folder) editPage(id, { position }, { auto: true });
      else editPage(id, { folder, position });
    }
  };
  apply(next);
  if (before.size) recordUndo({ undo: () => apply(before), redo: () => apply(next) });
}

/** 選んだページをまとめて移す。at があればその位置へ、無ければ移した先の名前の順の所へ。動いたページ数を返す */
export function movePages(ids: Iterable<string>, folder: string | null, at?: Spot): number {
  const moved = [...new Set(ids)].flatMap((id) => state.pages.get(id) ?? []);
  const next = new Map<string, Place>();
  if (at) {
    moved.sort((a, b) => byText(a.folder ?? "", b.folder ?? "") || byPlace(a, b));
    const there = [...state.pages.values()].filter((p) => p.folder === folder).sort(byPlace);
    for (const [id, position] of reorder(there, moved, at)) next.set(id, { folder, position });
  } else for (const p of moved) if (p.folder !== folder) next.set(p.id, { folder, position: null });
  setPlaces(next);
  return moved.filter((p) => next.has(p.id)).length;
}

/** 手で並べた順をやめて、名前の順に戻す */
export function resetOrder(folder: string | null) {
  const placed = [...state.pages.values()].filter((p) => p.folder === folder && typeof p.position === "number");
  setPlaces(new Map(placed.map((p) => [p.id, { folder, position: null }])));
}

/** 書き換えた後のページを返す。もう無いページなら null */
export function editPage(id: string, patch: Partial<Pick<Page, "title" | "body" | "folder" | "position">>, opts: { auto?: boolean } = {}): Page | null {
  const cur = state.pages.get(id);
  if (!cur) return null;
  if (patch.title !== undefined && patch.title !== cur.title) scheduleRenameFollow(id, cur.title);
  if (patch.folder !== undefined) patch = { ...patch, folder: normalizeWorkspace(patch.folder) };
  // 前の置き場所での位置は、移した先では意味が無い
  if (patch.folder !== undefined && patch.folder !== cur.folder && patch.position === undefined) patch = { ...patch, position: null };
  // 並べ替えただけなら、書いた人と更新日時は変えない（サーバーと同じ）
  const onlyOrder = Object.keys(patch).every((k) => k === "position");
  const next: Page = { ...cur, ...patch, ...(onlyOrder ? {} : { updatedAt: Date.now(), updatedBy: state.me }) };
  putPage(next);
  if (next.folder && next.folder !== cur.folder) changeKept([next.folder]);
  if (!opts.auto && (patch.body !== undefined || patch.title !== undefined)) markMine(id);
  const o = state.outbox.get(id);
  const auto = !!opts.auto && (!o || !!o.auto);
  putOutbox(
    o
      ? { ...o, rev: o.rev + 1, auto, error: undefined }
      : { id, baseEtag: cur.etag, baseTitle: cur.title, baseBody: cur.body, baseFolder: cur.folder, basePosition: cur.position, rev: 1, auto },
  );
  state.saveState = "pending";
  indexSoon(next);
  notify();
  scheduleFlush();
  return next;
}

/** 本文の一部を置き換える。アップロードが終わる前に別のページへ移っていても、元のページに反映する */
export function replaceInPage(id: string, from: string, to: string) {
  const p = state.pages.get(id);
  const at = p ? p.body.indexOf(from) : -1;
  if (!p || at < 0) return;
  const next = editPage(id, { body: p.body.slice(0, at) + to + p.body.slice(at + from.length) });
  if (next) emitPage(next, true); // もう一度開いている画面にも反映
}

/** 前回アップロードの途中で閉じたページ。仮の URL はもう使えないので、失敗と分かる印に替えて保存できるようにする */
export function recoverUploads() {
  for (const o of [...state.outbox.values()]) {
    const p = state.pages.get(o.id);
    if (!p || o.conflict) continue;
    const body = abandonUploads(p.body);
    if (body && body !== p.body) editPage(o.id, { body }, { auto: o.auto });
  }
}

/** 履歴から戻す。今の版は履歴に残る */
export function restoreFromHistory(id: string, title: string, body: string) {
  editPage(id, { title, body });
  const o = state.outbox.get(id);
  if (o) putOutbox({ ...o, keep: true });
  scheduleFlush(0);
}
