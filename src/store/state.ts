import type { Member, Page } from "../../shared/types";
import * as idb from "../kit/idb";

export type OutboxItem = {
  id: string;
  baseEtag: string | null;
  baseTitle: string;
  baseBody: string;
  /** 編集を始めた時の置き場所。その間に他の人が移していたら、移した先に従う */
  baseFolder?: string | null;
  /** 編集を始めた時の並び順の位置 */
  basePosition?: number | null;
  /** 送ったが返事が無かった中身（最初と最後）。届いていた時に、自分の書いた分とぶつけないため */
  lost?: Pick<Page, "title" | "body">[];
  /** 置き換える前の版を、間隔に関わらず履歴に残してもらう */
  keep?: boolean;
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

/** kind が mention なら @名前 で呼ばれたお知らせで、line がその行。new と moved は、見守るワークスペースに作られた・移ってきたページ。無ければページの更新 */
export type Notice = { pageId: string; by: string; at: number; read: boolean; kind?: "mention" | "new" | "moved"; line?: string };

export const state = {
  ready: false,
  /** 自分の名前。ログインの前は、名前だけで使っていた頃の物か、空 */
  me: "",
  /** 最後にログインした人 */
  account: null as Member | null,
  /** アカウントを作った人の名前。まだ何も書いていない人も、@名前 や担当として読めるように */
  members: [] as string[],
  /** ログインしていない、または切れた。手元のページと送り残しは、ログインし直すまで残しておく */
  needLogin: false,
  firstSyncDone: false,
  pages: new Map<string, Page>(),
  outbox: new Map<string, OutboxItem>(),
  /** 残しておくワークスペース（ページが無い物も含む）。変えるのは kept.ts だけ */
  workspaces: new Set<string>(),
  /** まだサーバーに届いていない、ワークスペースの追加（true）と削除（false） */
  workspaceChanges: new Map<string, boolean>(),
  /** 手で並べたワークスペースの位置（同じ段の中で、小さいほど上）。変えるのは kept.ts だけ */
  workspaceOrder: new Map<string, number>(),
  /** まだサーバーに届いていない位置の変更。null は名前の順に戻した物 */
  workspaceMoves: new Map<string, number | null>(),
  /** ノートブックの印が付いたワークスペース。効くのは一番上の段だけ（note/workspace.ts の notebooksIn）。変えるのは kept.ts だけ */
  notebooks: new Set<string>(),
  /** まだサーバーに届いていない、ノートブックの印の付け外し */
  notebookChanges: new Map<string, boolean>(),
  recent: [] as { id: string; at: number }[],
  /** 自分が書いたことのあるページ（更新のお知らせの対象）。この端末だけに覚える */
  mine: new Set<string>(),
  notices: [] as Notice[],
  /** 開いたことのあるページ。「前に見た時からの変更」を控える対象。この端末だけに覚える */
  opened: new Set<string>(),
  /** 見ていない間に変わったページ。前に見た時の本文を kv の seen:ID に控えてある */
  unseen: new Set<string>(),
  saveState: "saved" as SaveState,
  presence: new Map<string, { name: string; at: number }[]>(),
  error: "",
};

/** @名前 や担当として読む名前の元。peopleOf に渡す */
export const writers = (more: Page[] = []): { updatedBy: string }[] => [...state.members.map((updatedBy) => ({ updatedBy })), ...state.pages.values(), ...more];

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
export const workspacesChanged = () => void workspaceTick++;

export const unsentWorkspaces = () => state.workspaceChanges.size > 0 || state.workspaceMoves.size > 0 || state.notebookChanges.size > 0;
/** まだサーバーに届いていない変更があるか */
export const hasUnsent = () => state.outbox.size > 0 || unsentWorkspaces();

// 自ページの編集は、自ページ以外からの被リンク・言及に影響しない。
export const getReferenceTick = (id: string) => referenceTick - (ownReferenceChanges.get(id) ?? 0);

export function pageChanged(before: Page | undefined, after: Page | undefined) {
  const id = (after ?? before)?.id;
  if (!id) return;
  if (!before || !after || before.title !== after.title || before.folder !== after.folder || before.position !== after.position) workspaceTick++;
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

const pageListeners = new Map<string, Set<(p: Page, remote: boolean) => void>>();

export function subscribePage(id: string, fn: (p: Page, remote: boolean) => void) {
  const set = pageListeners.get(id) ?? new Set();
  pageListeners.set(id, set);
  set.add(fn);
  return () => set.delete(fn);
}

export const emitPage = (p: Page, isRemote: boolean) => pageListeners.get(p.id)?.forEach((f) => f(p, isRemote));

export function putPage(p: Page) {
  pageChanged(state.pages.get(p.id), p);
  state.pages.set(p.id, p);
  idb.put("pages", p.id, p);
}

export function putOutbox(o: OutboxItem) {
  state.outbox.set(o.id, o);
  idb.put("outbox", o.id, o);
}

export function dropOutbox(id: string) {
  state.outbox.delete(id);
  idb.del("outbox", id);
}

export const appToast = (text: string, ms = 6000) => window.dispatchEvent(new CustomEvent("app-toast", { detail: { text, ms } }));
