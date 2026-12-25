import * as idb from "../kit/idb";
import { ancestors } from "../../shared/frontmatter";
import { connected } from "./connection";
import { followWs } from "./mine";
import { ServerError } from "./remote/types";
import { state, unsentWorkspaces, workspacesChanged } from "./state";

/** 空のワークスペースも残すための一覧と、並び順・ノートブックの印、まだサーバーに届いていない変更 */

const LIST_KEY = "workspaces";
const CHANGES_KEY = "workspaceChanges";
const ORDER_KEY = "workspaceOrder";
const MOVES_KEY = "workspaceMoves";
const NOTEBOOKS_KEY = "notebooks";
const MARKS_KEY = "notebookChanges";

export async function loadKept() {
  const [list, changes, order, moves, notebooks, marks] = await Promise.all([
    idb.kvGet<string[]>(LIST_KEY),
    idb.kvGet<[string, boolean][]>(CHANGES_KEY),
    idb.kvGet<[string, number][]>(ORDER_KEY),
    idb.kvGet<[string, number | null][]>(MOVES_KEY),
    idb.kvGet<string[]>(NOTEBOOKS_KEY),
    idb.kvGet<[string, boolean][]>(MARKS_KEY),
  ]);
  state.workspaceChanges = new Map(changes ?? []);
  state.workspaceMoves = new Map(moves ?? []);
  state.notebookChanges = new Map(marks ?? []);
  takeKept(list ?? [], order ?? [], notebooks ?? []);
}

/** 1件ずつ手元に反映する。外したワークスペースの位置と印は忘れる（サーバーと同じ） */
function keep(ws: string, on: boolean) {
  if (on) state.workspaces.add(ws);
  else {
    state.workspaces.delete(ws);
    state.workspaceOrder.delete(ws);
    state.notebooks.delete(ws);
  }
}
function place(ws: string, position: number | null) {
  if (position === null) state.workspaceOrder.delete(ws);
  else state.workspaceOrder.set(ws, position);
}
function mark(ws: string, on: boolean) {
  if (on) state.notebooks.add(ws);
  else state.notebooks.delete(ws);
}

/** サーバーの一覧に合わせる。まだ届いていない分は、こちらを優先する。moved は一緒に届いたページの [前, 今] の置き場所 */
export function takeKept(list: string[], order: [string, number][], notebooks: string[], moved: [string, string][] = []) {
  const before = state.workspaces;
  state.workspaces = new Set(list);
  state.workspaceOrder = new Map(order);
  state.notebooks = new Set(notebooks);
  for (const [ws, on] of state.workspaceChanges) keep(ws, on);
  for (const [ws, position] of state.workspaceMoves) place(ws, position);
  for (const [ws, on] of state.notebookChanges) mark(ws, on);
  followWs(before, moved);
  saveLists();
  workspacesChanged();
}

/** 一覧に足す・外す。足す物は上の段も含める。もうそうなっている分は送らない。送るのは呼んだ側（scheduleFlush） */
export function changeKept(add: Iterable<string>, remove: Iterable<string> = []) {
  const want = new Map<string, boolean>([...remove].map((ws) => [ws, false]));
  for (const path of add) for (const ws of ancestors(path)) want.set(ws, true);
  const before = new Set(state.workspaces);
  let changed = false;
  for (const [ws, on] of want) {
    if (on && state.workspaces.has(ws)) continue;
    keep(ws, on);
    state.workspaceChanges.set(ws, on);
    if (!on) {
      state.workspaceMoves.delete(ws);
      state.notebookChanges.delete(ws);
    }
    changed = true;
  }
  if (!changed) return;
  followWs(before);
  saveChanges();
}

/** 並び順の位置を変える。null は名前の順。送るのは呼んだ側（scheduleFlush） */
export function placeKept(order: Iterable<[string, number | null]>) {
  let changed = false;
  for (const [ws, position] of order) {
    if ((state.workspaceOrder.get(ws) ?? null) === position) continue;
    place(ws, position);
    state.workspaceMoves.set(ws, position);
    changed = true;
  }
  if (changed) saveChanges();
}

/** ノートブックの印を付け外しする。送るのは呼んだ側（scheduleFlush） */
export function markKept(marks: Iterable<[string, boolean]>) {
  let changed = false;
  for (const [ws, on] of marks) {
    if (state.notebooks.has(ws) === on) continue;
    mark(ws, on);
    state.notebookChanges.set(ws, on);
    changed = true;
  }
  if (changed) saveChanges();
}

function saveLists() {
  idb.kvSet(LIST_KEY, [...state.workspaces]);
  idb.kvSet(ORDER_KEY, [...state.workspaceOrder]);
  idb.kvSet(NOTEBOOKS_KEY, [...state.notebooks]);
}
function saveUnsent() {
  idb.kvSet(CHANGES_KEY, [...state.workspaceChanges]);
  idb.kvSet(MOVES_KEY, [...state.workspaceMoves]);
  idb.kvSet(MARKS_KEY, [...state.notebookChanges]);
}
function saveChanges() {
  state.saveState = "pending";
  saveLists();
  saveUnsent();
  workspacesChanged();
}

export async function sendKept() {
  if (!unsentWorkspaces()) return;
  const sent = [...state.workspaceChanges];
  const moves = [...state.workspaceMoves];
  const marks = [...state.notebookChanges];
  const pick = (on: boolean) => sent.filter((x) => x[1] === on).map(([ws]) => ws);
  try {
    await connected().changeWorkspaces(pick(true), pick(false), moves, marks);
  } catch (e) {
    if (!(e instanceof ServerError) || !e.refused) throw e; // 受け付けられない物は、送り直しても通らないので諦める
  }
  for (const [ws, on] of sent) if (state.workspaceChanges.get(ws) === on) state.workspaceChanges.delete(ws);
  for (const [ws, position] of moves) if (state.workspaceMoves.get(ws) === position) state.workspaceMoves.delete(ws);
  for (const [ws, on] of marks) if (state.notebookChanges.get(ws) === on) state.notebookChanges.delete(ws);
  saveUnsent();
}
