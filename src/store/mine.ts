import * as idb from "../kit/idb";
import { ancestors } from "../../shared/frontmatter";
import type { Page } from "../../shared/types";
import { renamedTo } from "../note/workspace";
import { personalSet, personalValue } from "./personal";
import { type Notice, notify, state } from "./state";

export const withId = (id: string) => (ids: string[]) => (ids.includes(id) ? ids : [...ids, id]);
export const mineIds = personalValue<string[]>("mine", [], (v) => void (state.mine = new Set(v)));
export const openedIds = personalValue<string[]>("opened", [], (v) => void (state.opened = new Set(v)));

export const recentList = personalValue<typeof state.recent>("recent", [], (v) => {
  state.recent = v;
  notify();
});

export const noticeList = personalValue<Notice[]>("notices", [], (v) => {
  state.notices = v;
  notify();
});

export const pins = personalSet("pins", () => notify());
const watching = personalSet("watching", () => notify());
const watchingWs = personalSet("watching-ws", () => notify());

/** 人ごとの記録の置き場所。別の人がログインしたら消す */
export const PERSONAL_KEYS = ["mine", "opened", "recent", "notices", "pins", "watching", "watching-ws", "muted", "hidden-totals", "notebook"];

/** お知らせが届くページ（自分が書いた物・見守るワークスペースの中の物）だが、お知らせを止めたもの */
const muted = personalSet("muted", () => notify());

/** この置き場所を見守っているワークスペース（自分か上の段）。無ければ null */
export const watchedWs = (folder: string | null) => ancestors(folder).find((ws) => watchingWs.has(ws)) ?? null;
export const watchWs = (ws: string, on: boolean) => watchingWs.set(ws, on);

/** ワークスペースの名前や場所が変わったら、見守りも付いていく。消えた物の印は残し、同じ名前で戻ってきたらまた働く */
export function followWs(before: ReadonlySet<string>, moved?: [string, string][]) {
  for (const ws of watchingWs.ids()) {
    const to = renamedTo(ws, before, state.workspaces, moved);
    if (to === null) continue;
    watchingWs.set(ws, false);
    watchingWs.set(to, true);
  }
}

/** 更新のお知らせが届くページか。自分が書いたページ・見守ると決めたページ・見守るワークスペースの中のページ */
export const isWatched = (p: Pick<Page, "id" | "folder">) => watching.has(p.id) || (!muted.has(p.id) && (state.mine.has(p.id) || watchedWs(p.folder) !== null));

export function setWatched(id: string, on: boolean) {
  watching.set(id, on);
  muted.set(id, !on);
}

export function markMine(id: string) {
  if (state.mine.has(id)) return;
  state.mine = new Set(mineIds.update(withId(id)));
}

export function touchRecent(id: string) {
  state.recent = recentList.update((now) => [{ id, at: Date.now() }, ...now.filter((r) => r.id !== id)].slice(0, 50));
}

/** 表の集計のうち、消した物。本文には書かない */
export const hiddenTotals = personalSet("hidden-totals", () => {});

/** キーは summary の文字＋何個目か。配列は以前の形式（通し番号）で、エディタが読み替える */
type SavedToggles = Record<string, boolean> | (boolean | null)[];

const toggleCache = new Map<string, SavedToggles>();

export async function loadToggles(pageId: string): Promise<SavedToggles> {
  const cached = toggleCache.get(pageId);
  if (cached) return cached;
  const v = (await idb.kvGet<SavedToggles>(`toggle:${pageId}`)) ?? {};
  toggleCache.set(pageId, v);
  return v;
}

export function saveToggles(pageId: string, open: Record<string, boolean>) {
  toggleCache.set(pageId, open);
  idb.kvSet(`toggle:${pageId}`, open);
}
