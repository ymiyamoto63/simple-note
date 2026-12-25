import type { Page } from "../../shared/types";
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
    editPage(p.id, { folder: next, position: p.position ?? null }, { auto: true }); // 中の並び順はそのまま
    n++;
  }
  return n;
}

/** ワークスペースを削除し、配下のページを一段上へ移す。削除したページ数ではなく移したページ数を返す */
export function deleteWorkspace(ws: string) {
  const before = new Map<string, Pick<Page, "folder" | "position">>();
  let n = 0;
  for (const p of [...state.pages.values()]) {
    const next = folderAfterWorkspaceDeletion(p.folder, ws);
    if (next === undefined || next === p.folder) continue;
    before.set(p.id, { folder: p.folder, position: p.position ?? null });
    editPage(p.id, { folder: next }, { auto: true });
    n++;
  }
  if (n) {
    recordUndo({
      undo: () => {
        for (const [id, place] of before) editPage(id, place, { auto: true });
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
