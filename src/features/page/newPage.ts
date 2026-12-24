import { currentPath, navigate } from "../../kit/router";
import { newNoteBody } from "../../note/newNote";
import { createPage, state } from "../../store";

/** 今見ているページのワークスペース。新しいページはここに作る（ページを見ていなければ未分類） */
export function currentFolder(): string | null {
  const path = currentPath();
  return (path.startsWith("/p/") && state.pages.get(path.slice(3))?.folder) || null;
}

export function newPage(title = "", folder: string | null = null) {
  const p = createPage({ title, folder, body: newNoteBody() });
  navigate(`/p/${p.id}`);
  return p;
}
