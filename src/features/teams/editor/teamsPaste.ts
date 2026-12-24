import { isolateHistory } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { OWN_HTML } from "../../../editor/ownHtml";
import { htmlToMarkdown, looksLikeRichHtml } from "../../../editor/htmlToMarkdown";
import { linkTo } from "../../../note/pasteUrl";
import { isNoteHead, placeLabel, quoteBody, splitMessage } from "../domain/teamsLink";
import { toast } from "../../../kit/toast";
import { inCodeBlock, inUrlPlace, shiftHeld } from "../../../editor/paste";

/**
 * 【実験】Teams のメッセージの控え。リンクを空の行に貼ると引用の見出しになり、続けて本文を貼るとその下に入る。
 * 本文に残るのはただの Markdown の引用なので、この機能を外しても控えは読める。
 */
export const teamsPaste = EditorView.domEventHandlers({
  paste(e, view) {
    const dt = e.clipboardData;
    const { state } = view;
    const sel = state.selection.main;
    const text = dt?.getData("text/plain") ?? "";
    // Shift 付きは、いつもどおり文字だけを貼る
    if (!dt || !text.trim() || dt.files.length || shiftHeld || !sel.empty || inCodeBlock(state, sel.from) || inUrlPlace(state, sel.from)) return false;
    const html = dt.getData("text/html");
    if (html.includes(OWN_HTML)) return false; // このアプリでコピーしたもの
    const line = state.doc.lineAt(sel.from);

    const msg = splitMessage(text);
    if (msg) {
      const link = linkTo(placeLabel(msg.place), msg.place.url);
      const empty = !line.text.trim();
      if (!empty && msg.rest) return false; // 文の途中に貼った文章は、控えにしない
      e.preventDefault();
      const from = empty ? line.from : sel.from;
      const to = empty ? line.to : sel.from;
      // 前の引用とくっつかないように、空行を挟む
      const gap = empty && line.number > 1 && state.doc.line(line.number - 1).text.trim() ? "\n" : "";
      const insert = !empty ? link : `${gap}> ${link}\n${msg.rest ? `${quoteBody(msg.rest)}\n\n` : "> "}`;
      // 先に貼ったままを入れておき、Ctrl+Z を1回押すとそこへ戻るようにする
      const raw = text.trim().replace(/\r\n?/g, "\n");
      view.dispatch({ changes: { from, to, insert: raw }, selection: { anchor: from + raw.length }, userEvent: "input.paste" });
      view.dispatch({
        changes: { from, to: from + raw.length, insert },
        selection: { anchor: from + insert.length },
        annotations: isolateHistory.of("full"),
        scrollIntoView: true,
        userEvent: "input",
      });
      if (empty && !msg.rest) toast("続けてメッセージの本文を貼ると、この控えに入ります");
      return true;
    }

    // 控えの見出しのすぐ下の、空の引用の行に貼った本文
    if (/^\s*>\s*$/.test(line.text) && line.number > 1 && isNoteHead(state.doc.line(line.number - 1).text)) {
      e.preventDefault();
      const md = (html && looksLikeRichHtml(html) && htmlToMarkdown(html)) || text;
      // 引用の外へ出ておく。続けて次のメッセージのリンクを貼れる
      const insert = `${quoteBody(md)}\n\n`;
      view.dispatch({ changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + insert.length }, scrollIntoView: true, userEvent: "input.paste" });
      return true;
    }
    return false;
  },
});
