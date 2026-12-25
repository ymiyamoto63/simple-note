import { droppedInto, notebooksIn } from "../note/workspace";
import { notify, state, workspacesChanged } from "./state";
import { recordUndo } from "./undo";
import { change, orderOf, renameWorkspace, siblings, workspaces } from "./workspaces";

/**
 * ノートブック = ワークスペースをまとめて、切り替えて使う単位。
 * 中身は一番上の段のワークスペースそのもので、入れ子・検索（in:）・書き出しの置き場所はそのまま使える。ここは印と切り替えだけを持つ。
 * 印は全員で共通。どれを見ているかは端末ごと
 */

/** この端末で見ているノートブック。別のタブとは分け、開き直した時は最後に選んだ物から始める */
const SHOWING_KEY = "notebook";
let showing: string | null = null;
try {
  showing = localStorage.getItem(SHOWING_KEY);
} catch {
  /* 使えない環境ではメモリだけ */
}

/** 左メニューの並びの順 */
export const notebooks = () => notebooksIn(siblings(null).map((s) => s.id), state.notebooks);

/** 見ているノートブック。null は「すべて」。消された・ノートブックでなくなった時も「すべて」に戻る */
export const currentNotebook = () => (showing && notebooksIn([showing], state.notebooks)[0]) || null;

/** 切り替える。null は「すべて」 */
export function showNotebook(ws: string | null) {
  showing = ws;
  try {
    if (ws) localStorage.setItem(SHOWING_KEY, ws);
    else localStorage.removeItem(SHOWING_KEY);
  } catch {
    /* noop */
  }
  workspacesChanged();
  notify();
}

/** 一番上の段のワークスペースを、ノートブックにする・やめる。中身は動かない */
export function setNotebook(ws: string, on: boolean) {
  const set = (v: boolean) => change([], [], [], [[ws, v]]);
  set(on);
  recordUndo({ undo: () => set(!on), redo: () => set(on) });
}

/**
 * ワークスペース（一番上の段）をノートブックに入れる。まだ無いノートブックなら作る。
 * 中に同じ名前がある物は入れない。返り値は入れた数
 */
export function putInNotebook(notebook: string, list: string[]) {
  const all = workspaces();
  const isNew = !all.includes(notebook);
  const moves = list.flatMap((from): [string, string][] => {
    const to = droppedInto(from, notebook);
    return to && to !== from && !all.includes(to) ? [[from, to]] : [];
  });
  const before = orderOf(moves.map(([from]) => from));
  const run = () => {
    change([notebook], [], [], [[notebook, true]]);
    for (const [from, to] of moves) renameWorkspace(from, to);
    // 手で並べていた物は、新しいノートブックの中でもその順にする
    if (isNew && before.some(([, position]) => position !== null)) change([], [], moves.map(([, to], i) => [to, i + 1]));
  };
  run();
  recordUndo({
    undo: () => {
      for (const [from, to] of moves) renameWorkspace(to, from);
      change([], isNew && !workspaces().some((ws) => ws.startsWith(`${notebook}/`)) ? [notebook] : [], before);
    },
    redo: run,
  });
  return moves.length;
}
