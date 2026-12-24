import { useEffect, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { EditorView } from "@codemirror/view";
import { state } from "../../store";
import { importNotes } from "../transfer/importNotes";
import type { EditorMod } from "./editorModule";

/** ページへのファイルのドロップ。返り値は、ファイルを持って上に来ているか */
export function useFileDrop(id: string, mod: EditorMod | null, view: RefObject<EditorView | null>): boolean {
  // ページのどこにファイルを落としても添付できるように（エディタの外に落とすとブラウザがファイルを開いてしまうため）
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!hasFiles(e)) return;
      e.preventDefault();
      // エディタの上に落とした時はエディタ側で落とした位置に入れる
      if ((e.target as HTMLElement).closest?.(".cm-editor")) return;
      const v = view.current;
      const files = [...(e.dataTransfer?.files ?? [])];
      if (v && mod && files.length) mod.insertFiles(v, files, v.state.doc.length);
    };
    // Markdown のファイルは、添付ではなくページにする（添付したい時は / の「画像・ファイル」から）
    const dropNotes = (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length || !files.every((f) => /\.(?:md|markdown)$/i.test(f.name))) return;
      if ((e.target as HTMLElement).closest?.(".sidebar")) return; // 落としたワークスペースに入れる（Sidebar）
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      setDragging(false);
      void importNotes(files, state.pages.get(id)?.folder ?? null);
    };
    addEventListener("dragenter", enter);
    addEventListener("dragleave", leave);
    addEventListener("dragover", over);
    // 左メニューに落とした時は、こちらまで届かない
    const done = () => {
      depth = 0;
      setDragging(false);
    };
    addEventListener("files-dropped", done);
    addEventListener("drop", dropNotes, true);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragenter", enter);
      removeEventListener("dragleave", leave);
      removeEventListener("dragover", over);
      removeEventListener("files-dropped", done);
      removeEventListener("drop", dropNotes, true);
      removeEventListener("drop", drop);
    };
  }, [id, mod]);
  return dragging;
}
