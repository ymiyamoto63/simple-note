import { syntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { formatTable, splitRow } from "../domain/table";

/** 表の中で Tab: 列幅を揃えて次のセルへ */
export function tableTab(dir: 1 | -1) {
  return (view: EditorView) => {
    const { state } = view;
    const head = state.selection.main.head;
    let table: { from: number; to: number } | null = null;
    syntaxTree(state).iterate({
      from: head,
      to: head,
      enter: (n) => {
        if (n.name === "Table") table = { from: state.doc.lineAt(n.from).from, to: state.doc.lineAt(n.to).to };
      },
    });
    if (!table) return false;
    const { from, to } = table as { from: number; to: number };
    const text = state.doc.sliceString(from, to);
    if (/^\s*>/.test(text)) return false; // 引用の中の表は、行頭の > まで表の一部として崩してしまう
    const formatted = formatTable(text);
    // 今のセル番号を数えてから整形し、整形後の次のセルへ移る
    const before = state.doc.sliceString(from, head);
    const lineIdx = before.split("\n").length - 1;
    const colIdx = (before.slice(before.lastIndexOf("\n") + 1).replace(/\\\|/g, "").match(/\|/g) ?? []).length - 1;
    const lines = formatted.split("\n");
    let target = { line: lineIdx, col: colIdx + dir };
    const cols = splitRow(lines[0] ?? "").length;
    if (target.col >= cols) target = { line: target.line + 1, col: 0 };
    if (target.col < 0) target = { line: target.line - 1, col: cols - 1 };
    if (target.line === 1) target.line += dir; // 区切り行は飛ばす
    let insert = formatted;
    if (target.line >= lines.length) {
      insert = formatted + "\n" + formatted.slice(0, formatted.length - formatted.trimStart().length) + "| " + Array(cols).fill("   ").join(" | ") + " |";
    }
    const newLines = insert.split("\n");
    const tl = Math.max(0, Math.min(target.line, newLines.length - 1));
    let offset = newLines.slice(0, tl).reduce((n, l) => n + l.length + 1, 0);
    const row = newLines[tl] ?? "";
    let pipes = -1;
    for (let i = 0; i < row.length; i++) {
      if (row[i] === "|" && row[i - 1] !== "\\") pipes++;
      if (pipes === target.col) {
        offset += i + 2;
        break;
      }
    }
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + Math.min(offset, insert.length) } });
    return true;
  };
}
