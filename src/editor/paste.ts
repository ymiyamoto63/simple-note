import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { insertFiles } from "./complete";
import { looksLikeTsv, tsvToMarkdown } from "../lib/table";
import { htmlToMarkdown, looksLikeRichHtml } from "../lib/htmlToMarkdown";

let shiftHeld = false;
addEventListener("keydown", (e) => (shiftHeld = e.shiftKey), true);
addEventListener("keyup", (e) => (shiftHeld = e.shiftKey), true);

const URL_RE = /^https?:\/\/\S+$/;

/** コードブロックの中身か（``` の行は含まない） */
function inCodeBlock(state: EditorState, pos: number) {
  let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, -1);
  while (node && node.name !== "FencedCode") node = node.parent;
  if (!node) return false;
  const line = state.doc.lineAt(pos).number;
  const closed = node.getChildren("CodeMark").length > 1;
  return line > state.doc.lineAt(node.from).number && (!closed || line < state.doc.lineAt(node.to).number);
}

export const pasteHandlers = EditorView.domEventHandlers({
  paste(e, view) {
    const dt = e.clipboardData;
    if (!dt) return false;
    const files = [...dt.files];
    const text = dt.getData("text/plain");
    // 画像（スクリーンショット等）。Excel はセルの画像も一緒に載せてくるので、TSV がある時は表を優先する
    if (files.length && !(text && looksLikeTsv(text))) {
      e.preventDefault();
      insertFiles(view, files, view.state.selection.main.from);
      return true;
    }
    if (!text) return false;
    const sel = view.state.selection.main;
    if (inCodeBlock(view.state, sel.from)) return false; // コードは書いてあるまま貼る
    // 選択中の文字列に URL を貼るとリンクにする
    if (!sel.empty && URL_RE.test(text.trim())) {
      const label = view.state.doc.sliceString(sel.from, sel.to);
      if (!label.includes("\n")) {
        e.preventDefault();
        const insert = `[${label}](${text.trim()})`;
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length } });
        return true;
      }
    }
    // Excel・スプレッドシートのセルは GFM の表に。Shift 付きで貼ると TSV のまま
    if (!shiftHeld && looksLikeTsv(text)) {
      e.preventDefault();
      const md = tsvToMarkdown(text);
      // 表の前後に空行を置く（前の行が HTML ブロックや段落だと表として読まれないため）
      const doc = view.state.doc;
      const line = doc.lineAt(sel.from);
      const textBefore = line.text.slice(0, sel.from - line.from);
      const prevLine = line.number > 1 ? doc.line(line.number - 1).text : "";
      const before = textBefore.trim() ? "\n\n" : textBefore === "" && prevLine.trim() ? "\n" : "";
      const insert = before + md + "\n\n";
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length } });
      return true;
    }
    // Copilot の回答・Web ページ・Word などの書式付きの文章は Markdown にする。Shift 付きで貼ると文字だけ
    const html = shiftHeld ? "" : dt.getData("text/html");
    if (html && looksLikeRichHtml(html)) {
      const md = htmlToMarkdown(html);
      if (md) {
        e.preventDefault();
        const line = view.state.doc.lineAt(sel.from);
        const textBefore = line.text.slice(0, sel.from - line.from);
        // 見出しやリストを含む時は、行の途中に貼っても新しい行から始める
        const before = md.includes("\n") && textBefore.trim() ? "\n\n" : "";
        const insert = before + md;
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, userEvent: "input.paste" });
        return true;
      }
    }
    return false;
  },
  drop(e, view) {
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return false;
    e.preventDefault();
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
    insertFiles(view, files, view.state.doc.lineAt(pos).to);
    return true;
  },
});
