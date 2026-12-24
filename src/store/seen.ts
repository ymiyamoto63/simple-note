import type { Page } from "../../shared/types";
import * as idb from "../kit/idb";
import { openedIds, withId } from "./mine";
import { state } from "./state";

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
export const watchingLive = (id: string) => viewing?.id === id && Date.now() - viewing.since > LIVE_AFTER;

export function keepSeen(before: Page) {
  if (state.unseen.has(before.id)) return; // もっと前に見た時の本文がある
  state.unseen.add(before.id);
  seenBodies.set(before.id, before.body);
  idb.kvSet(`seen:${before.id}`, before.body);
  idb.kvSet("unseen", [...state.unseen]);
}

export function dropSeen(id: string) {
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
