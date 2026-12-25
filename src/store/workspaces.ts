import type { Page } from "../../shared/types";
import { type Spot, allWorkspaces, byWsPlace, droppedInto, folderAfterWorkspaceDeletion, isUnder, lastName, movedFolder, parentOf, reorder } from "../note/workspace";
import { changeKept, markKept, placeKept } from "./kept";
import { editPage } from "./pages";
import { scheduleFlush } from "./send";
import { notify, state } from "./state";
import { recordUndo } from "./undo";

/** すべてのワークスペースの名前（空の物と、途中の段も含む） */
export const workspaces = () => allWorkspaces(state.pages.values(), state.workspaces);

export type Order = [string, number | null][];
export const orderOf = (paths: string[]): Order => paths.map((ws) => [ws, state.workspaceOrder.get(ws) ?? null]);

/** 名前の一覧・並び順・ノートブックの印をまとめて変え、送る */
export function change(add: Iterable<string>, remove: Iterable<string> = [], order: Order = [], marks: [string, boolean][] = []) {
  changeKept(add, remove);
  placeKept(order);
  markKept(marks);
  notify();
  scheduleFlush();
}

/** 空のワークスペースを作る。もうあれば false */
export function addWorkspace(ws: string) {
  if (workspaces().includes(ws)) return false;
  change([ws]);
  return true;
}

/** ws と配下を一覧から外し、to が返す名前に置き換える。follows の物は並び順も引き継ぐ。ノートブックの印は付いていく。返り値は外した物とその並び順・印、新しく増えた物 */
function replace(ws: string, to: (path: string) => string | null | undefined, follows: (path: string) => boolean) {
  const all = workspaces();
  const old = all.filter((x) => isUnder(x, ws));
  const oldOrder = orderOf(old);
  const oldMarks = old.filter((x) => state.notebooks.has(x)).map((x): [string, boolean] => [x, true]);
  const next = old.flatMap((x) => to(x) ?? []);
  /** 元からある所と合わさるか。その時は、元からある方の位置と印のまま */
  const met = (path: string) => all.includes(path) && !old.includes(path);
  const marks = oldMarks.flatMap(([x]): [string, boolean][] => {
    const path = to(x);
    return path && !met(path) ? [[path, true]] : [];
  });
  const order = oldOrder.flatMap(([x, position]): Order => {
    const path = to(x);
    return path && !met(path) && position !== null && follows(x) ? [[path, position]] : [];
  });
  change(next, old, order, marks);
  return { old, oldOrder, oldMarks, added: next.filter((x) => !all.includes(x)) };
}

/** ワークスペースの名前を変える（＝配下のページの置き場所を書き換える）。入れ子も一緒に移る。変えたページ数を返す */
export function renameWorkspace(from: string, to: string) {
  replace(from, (path) => movedFolder(path, from, to), (path) => path !== from || parentOf(from) === parentOf(to));
  let n = 0;
  for (const p of [...state.pages.values()]) {
    const next = movedFolder(p.folder, from, to);
    if (next === undefined || next === p.folder) continue;
    editPage(p.id, { folder: next, position: p.position ?? null }, { auto: true }); // 中の並び順はそのまま
    n++;
  }
  return n;
}

/** 同じ段のワークスペース。今の並びの順 */
export const siblings = (parent: string | null) =>
  workspaces()
    .filter((ws) => parentOf(ws) === parent)
    .map((ws) => ({ id: ws, name: lastName(ws), position: state.workspaceOrder.get(ws) ?? null }))
    .sort(byWsPlace);

/**
 * ワークスペースを parent の中（null は一番上の段）へ移すか、同じ段の中で並べ替える。at があればその位置へ。
 * 返り値は新しい名前。自分の中や、同じ名前の物がある所へは移せないので null
 */
export function moveWorkspace(from: string, parent: string | null, at?: Spot): string | null {
  const to = droppedInto(from, parent);
  if (to === null || (to !== from && workspaces().includes(to))) return null;
  const there = siblings(parent);
  const spots = at ? reorder(there, [{ id: from, name: lastName(from), position: null }], at) : new Map<string, number>();
  const order: Order = [...spots].map(([ws, position]) => [ws === from ? to : ws, position]);
  if (to === from && !order.length) return to;
  const before = orderOf([...new Set([from, ...there.map((s) => s.id)])]);
  const run = (a: string, b: string, places: Order) => {
    if (a !== b) renameWorkspace(a, b);
    change([], [], places);
  };
  run(from, to, order);
  recordUndo({ undo: () => run(to, from, before), redo: () => run(from, to, order) });
  return to;
}

/** 手で並べた順をやめて、同じ段のワークスペースを名前の順に戻す */
export function resetWorkspaceOrder(parent: string | null) {
  const before = orderOf(siblings(parent).map((s) => s.id));
  const reset = () => change([], [], before.map(([ws]) => [ws, null]));
  reset();
  recordUndo({ undo: () => change([], [], before), redo: reset });
}

/** ワークスペースを削除し、配下のページを一段上へ移す。削除したページ数ではなく移したページ数を返す */
export function deleteWorkspace(ws: string) {
  const remove = () => {
    const names = replace(ws, (path) => folderAfterWorkspaceDeletion(path, ws), (path) => parentOf(path) !== ws);
    const moved: [string, Pick<Page, "folder" | "position">][] = [];
    for (const p of [...state.pages.values()]) {
      const next = folderAfterWorkspaceDeletion(p.folder, ws);
      if (next === undefined || next === p.folder) continue;
      moved.push([p.id, { folder: p.folder, position: p.position ?? null }]);
      editPage(p.id, { folder: next }, { auto: true });
    }
    return { ...names, moved };
  };
  let done = remove();
  const n = done.moved.length;
  recordUndo({
    undo: () => {
      change(done.old, done.added, done.oldOrder, done.oldMarks);
      for (const [id, place] of done.moved) editPage(id, place, { auto: true });
    },
    redo: () => void (done = remove()),
  });
  return n;
}
