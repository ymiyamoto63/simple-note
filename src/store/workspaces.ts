import type { Page } from "../../shared/types";
import { allWorkspaces, folderAfterWorkspaceDeletion, isUnder, movedFolder } from "../note/workspace";
import { changeKept } from "./kept";
import { editPage } from "./pages";
import { scheduleFlush } from "./send";
import { notify, state } from "./state";
import { recordUndo } from "./undo";

/** すべてのワークスペースの名前（空の物と、途中の段も含む） */
export const workspaces = () => allWorkspaces(state.pages.values(), state.workspaces);

function change(add: Iterable<string>, remove: Iterable<string> = []) {
  changeKept(add, remove);
  notify();
  scheduleFlush();
}

/** 空のワークスペースを作る。もうあれば false */
export function addWorkspace(ws: string) {
  if (workspaces().includes(ws)) return false;
  change([ws]);
  return true;
}

/** ws と配下を一覧から外し、to が返す名前に置き換える。返り値は外した物と、新しく増えた物 */
function replace(ws: string, to: (path: string) => string | null | undefined) {
  const all = workspaces();
  const old = all.filter((x) => isUnder(x, ws));
  const next = old.flatMap((x) => to(x) ?? []);
  change(next, old);
  return { old, added: next.filter((x) => !all.includes(x)) };
}

/** ワークスペースの名前を変える（＝配下のページの置き場所を書き換える）。入れ子も一緒に移る。変えたページ数を返す */
export function renameWorkspace(from: string, to: string) {
  replace(from, (path) => movedFolder(path, from, to));
  let n = 0;
  for (const p of [...state.pages.values()]) {
    const next = movedFolder(p.folder, from, to);
    if (next === undefined || next === p.folder) continue;
    editPage(p.id, { folder: next, position: p.position ?? null }, { auto: true }); // 中の並び順はそのまま
    n++;
  }
  return n;
}

/** ワークスペースを削除し、配下のページを一段上へ移す。削除したページ数ではなく移したページ数を返す */
export function deleteWorkspace(ws: string) {
  const before = new Map<string, Pick<Page, "folder" | "position">>();
  const remove = () => replace(ws, (path) => folderAfterWorkspaceDeletion(path, ws));
  const { old, added } = remove();
  for (const p of [...state.pages.values()]) {
    const next = folderAfterWorkspaceDeletion(p.folder, ws);
    if (next === undefined || next === p.folder) continue;
    before.set(p.id, { folder: p.folder, position: p.position ?? null });
    editPage(p.id, { folder: next }, { auto: true });
  }
  recordUndo({
    undo: () => {
      change(old, added);
      for (const [id, place] of before) editPage(id, place, { auto: true });
    },
    redo: () => {
      remove();
      for (const [id] of before) {
        const p = state.pages.get(id);
        if (!p) continue;
        const next = folderAfterWorkspaceDeletion(p.folder, ws);
        if (next !== undefined && next !== p.folder) editPage(id, { folder: next }, { auto: true });
      }
    },
  });
  return before.size;
}
