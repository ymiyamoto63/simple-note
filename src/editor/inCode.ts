import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

/** コードブロックの中身か（``` の行は含まない） */
export function inCodeBlock(state: EditorState, pos: number) {
  let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, -1);
  while (node && node.name !== "FencedCode") node = node.parent;
  if (!node) return false;
  const line = state.doc.lineAt(pos).number;
  const closed = node.getChildren("CodeMark").length > 1;
  return line > state.doc.lineAt(node.from).number && (!closed || line < state.doc.lineAt(node.to).number);
}
