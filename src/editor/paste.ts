import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { envOf } from "./env";
import { insertFiles, pendingUpload } from "./complete";
import { okfRange } from "./okf";
import { OWN_HTML } from "./ownHtml";
import { codeLang, fenced } from "./codePaste";
import { linkTo, shortLink } from "../note/pasteUrl";
import { looksLikeTsv, tsvToMarkdown } from "../features/tables/domain/table";
import { htmlToMarkdown, looksLikeRichHtml } from "./htmlToMarkdown";

export let shiftHeld = false;
addEventListener("keydown", (e) => (shiftHeld = e.shiftKey), true);
addEventListener("keyup", (e) => (shiftHeld = e.shiftKey), true);

const URL_RE = /^https?:\/\/\S+$/;

/** コードブロックの中身か（``` の行は含まない） */
export function inCodeBlock(state: EditorState, pos: number) {
  let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, -1);
  while (node && node.name !== "FencedCode") node = node.parent;
  if (!node) return false;
  const line = state.doc.lineAt(pos).number;
  const closed = node.getChildren("CodeMark").length > 1;
  return line > state.doc.lineAt(node.from).number && (!closed || line < state.doc.lineAt(node.to).number);
}

/** URL をそのまま書く所か（リンクのかっこの中、引用符の中、行内のコード、先頭のメタデータ） */
export function inUrlPlace(state: EditorState, pos: number) {
  if (pos < (okfRange(state.doc)?.body ?? 0) || /(?:\]\(|["'<=`])$/.test(state.sliceDoc(Math.max(0, pos - 2), pos))) return true;
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent)
    if (/^(?:Link|Image|InlineCode|HTMLTag)$/.test(n.name) && pos > n.from && pos < n.to) return true;
  return false;
}

/** 貼ったままの文字を入れてから、形を変える。Ctrl+Z を1回押すと、貼ったままの文字に戻る */
function pasteThen(view: EditorView, raw: string, insert: string) {
  const { from, to } = view.state.selection.main;
  view.dispatch({ changes: { from, to, insert: raw }, selection: { anchor: from + raw.length }, userEvent: "input.paste" });
  view.dispatch({ changes: { from, to: from + raw.length, insert }, selection: { anchor: from + insert.length }, annotations: isolateHistory.of("full"), scrollIntoView: true, userEvent: "input" });
}

/** HTML に埋め込まれた画像（data:）をファイルにする。読み込み前の仮の絵や目印の点のような、ごく小さい物は捨てる */
export function embeddedImage(src: string): File | null {
  const [, type, data] = /^data:(image\/(?:png|jpeg|gif|webp|bmp));base64,([\w+/=\s]+)$/i.exec(src) ?? [];
  if (!type || !data || data.length < 200) return null;
  try {
    return new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], `image.${type.slice(6).toLowerCase()}`, { type: type.toLowerCase() });
  } catch {
    return null; // 途中で切れている
  }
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
    // 画像だけを選んで写すと、文字は空で HTML にだけ入っている
    if (!text && !/<img\b/i.test(dt.getData("text/html"))) return false;
    const sel = view.state.selection.main;
    if (inCodeBlock(view.state, sel.from)) return false; // コードは書いてあるまま貼る
    // 選択中の文字列に URL を貼るとリンクにする
    if (!sel.empty && URL_RE.test(text.trim())) {
      const label = view.state.doc.sliceString(sel.from, sel.to);
      if (!label.includes("\n")) {
        e.preventDefault();
        const insert = linkTo(label, text.trim());
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length } });
        return true;
      }
    }
    // URL だけを貼った時は、短いリンクにする。Shift 付きか、Ctrl+Z を1回押すと URL のまま
    if (!shiftHeld && sel.empty && URL_RE.test(text.trim()) && !inUrlPlace(view.state, sel.from)) {
      const url = text.trim();
      const pages = envOf(view.state).pages;
      const link = shortLink(url, (id) => [...pages()].find((p) => p.id === id));
      if (link) {
        e.preventDefault();
        pasteThen(view, url, link);
        return true;
      }
    }
    // ソースコードやログはコードブロックに（# が見出しに、* が箇条書きに化けないように）。Shift 付きか Ctrl+Z で文字のまま
    const lang = shiftHeld || sel.from < (okfRange(view.state.doc)?.body ?? 0) ? null : codeLang(text, { html: dt.getData("text/html"), vscode: dt.getData("vscode-editor-data") });
    if (lang !== null) {
      e.preventDefault();
      const { doc } = view.state;
      const before = doc.lineAt(sel.from);
      const after = doc.lineAt(sel.to);
      pasteThen(view, text.replace(/\r\n?/g, "\n"), (sel.from > before.from ? "\n" : "") + fenced(text, lang) + (sel.to < after.to || after.number === doc.lines ? "\n" : ""));
      return true;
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
    if (html && !html.includes(OWN_HTML) && looksLikeRichHtml(html)) {
      const uploads: ReturnType<typeof pendingUpload>[] = [];
      const md = htmlToMarkdown(html, (src, alt) => {
        const file = embeddedImage(src);
        if (!file) return null;
        const upload = pendingUpload(file, alt);
        uploads.push(upload);
        return upload.local;
      });
      if (md) {
        e.preventDefault();
        const line = view.state.doc.lineAt(sel.from);
        const textBefore = line.text.slice(0, sel.from - line.from);
        // 見出しやリストを含む時は、行の途中に貼っても新しい行から始める
        const before = md.includes("\n") && textBefore.trim() ? "\n\n" : "";
        const insert = before + md;
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, userEvent: "input.paste" });
        for (const u of uploads) u.send(view);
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
