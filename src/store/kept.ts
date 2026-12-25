import * as idb from "../kit/idb";
import { ancestors } from "../note/workspace";
import { connected } from "./connection";
import { ServerError } from "./remote/types";
import { state, workspacesChanged } from "./state";

/** 空のワークスペースも残すための一覧と、まだサーバーに届いていない足し引き */

const LIST_KEY = "workspaces";
const CHANGES_KEY = "workspaceChanges";

export async function loadKept() {
  const [list, changes] = await Promise.all([idb.kvGet<string[]>(LIST_KEY), idb.kvGet<[string, boolean][]>(CHANGES_KEY)]);
  state.workspaceChanges = new Map(changes ?? []);
  takeKept(list ?? []);
}

/** サーバーの一覧に合わせる。まだ届いていない分は、こちらを優先する */
export function takeKept(list: string[]) {
  state.workspaces = new Set(list);
  for (const [ws, on] of state.workspaceChanges) {
    if (on) state.workspaces.add(ws);
    else state.workspaces.delete(ws);
  }
  idb.kvSet(LIST_KEY, [...state.workspaces]);
  workspacesChanged();
}

/** 一覧に足す・外す。足す物は上の段も含める。もうそうなっている分は送らない。送るのは呼んだ側（scheduleFlush） */
export function changeKept(add: Iterable<string>, remove: Iterable<string> = []) {
  const want = new Map<string, boolean>([...remove].map((ws) => [ws, false]));
  for (const path of add) for (const ws of ancestors(path)) want.set(ws, true);
  let changed = false;
  for (const [ws, on] of want) {
    if (on && state.workspaces.has(ws)) continue;
    if (on) state.workspaces.add(ws);
    else state.workspaces.delete(ws);
    state.workspaceChanges.set(ws, on);
    changed = true;
  }
  if (!changed) return;
  state.saveState = "pending";
  idb.kvSet(LIST_KEY, [...state.workspaces]);
  saveChanges();
  workspacesChanged();
}

const saveChanges = () => idb.kvSet(CHANGES_KEY, [...state.workspaceChanges]);

export async function sendKept() {
  const sent = [...state.workspaceChanges];
  if (!sent.length) return;
  const pick = (on: boolean) => sent.filter((x) => x[1] === on).map(([ws]) => ws);
  try {
    await connected().changeWorkspaces(pick(true), pick(false));
  } catch (e) {
    if (!(e instanceof ServerError) || !e.refused) throw e; // 受け付けられない物は、送り直しても通らないので諦める
  }
  for (const [ws, on] of sent) if (state.workspaceChanges.get(ws) === on) state.workspaceChanges.delete(ws);
  saveChanges();
}
