import { folderAfterWorkspaceDeletion, movedFolder } from "../note/workspace";
import { editPage } from "./pages";
import { state } from "./state";
import { recordUndo } from "./undo";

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
