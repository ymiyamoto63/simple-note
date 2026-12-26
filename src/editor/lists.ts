import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from "@codemirror/lang-markdown";
import { indentLess, indentMore, isolateHistory } from "@codemirror/commands";
import { EditorState, Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { closeGap, continuation, indentItems, nextMark, pasteInList, readItem, recount } from "../note/listEdit";
import { okfRange } from "./okf";
import { lineChanges, linesOf } from "./change";
import { inCodeBlock } from "./inCode";

/** 箇条書き・番号リストを書く時のキーと貼り付け */

const isRaw = (state: EditorState, pos: number) => inCodeBlock(state, pos) || pos < (okfRange(state.doc)?.body ?? 0);

/** 項目を、下の項目ごと1段深く・浅くする。箇条書きでなければ標準の字下げ */
const move = (dir: 1 | -1) => (view: EditorView) => {
  const { state } = view;
  const { main, ranges } = state.selection;
  const usual = dir > 0 ? indentMore : indentLess;
  if (state.readOnly || ranges.length > 1 || isRaw(state, main.from)) return usual(view);
  const first = state.doc.lineAt(main.from);
  let last = state.doc.lineAt(main.to);
  // 次の行の頭まで選んだ時は、その行を含めない
  if (last.number > first.number && main.to === last.from) last = state.doc.line(last.number - 1);
  const lines = linesOf(state);
  const next = indentItems(lines, first.number - 1, last.number - 1, dir);
  if (!next) return usual(view);
  const changes = lineChanges(lines, next);
  if (changes.length) view.dispatch({ changes, scrollIntoView: true, userEvent: dir > 0 ? "input.indent" : "delete.dedent" });
  return true;
};
export const deeper = move(1);
export const shallower = move(-1);

/** 中身の無い項目で Enter を押したら、1段浅くするか、箇条書きを終える（標準の動きは、項目の書き方によって空行を足して続けてしまう） */
function leaveList(view: EditorView) {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (state.readOnly || ranges.length > 1 || !main.empty || isRaw(state, main.from)) return false;
  const line = state.doc.lineAt(main.from);
  const item = readItem(line.text);
  if (!item || line.text.slice(item.head).trim() || main.from < line.from + item.head) return false;
  if (item.indent) return shallower(view);
  view.dispatch({ changes: { from: line.from, to: line.to }, selection: { anchor: line.from }, scrollIntoView: true, userEvent: "input" });
  return true;
}

/** 項目の続きの行で Enter を押したら、次の項目を始める */
function nextFromBody(view: EditorView) {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (state.readOnly || ranges.length > 1 || !main.empty || isRaw(state, main.from)) return false;
  const line = state.doc.lineAt(main.from);
  if (!/^[ \t]+\S/.test(line.text) || !line.text.slice(0, main.from - line.from).trim()) return false;
  const mark = nextMark(linesOf(state), line.number - 1);
  if (!mark) return false;
  const added = state.doc.replace(main.from, main.from, state.toText(`\n${mark}`)).toString().split("\n");
  view.dispatch(
    { changes: { from: main.from, insert: `\n${mark}` }, selection: { anchor: main.from + 1 + mark.length }, scrollIntoView: true, userEvent: "input" },
    { changes: lineChanges(added, recount(added, line.number)), sequential: true },
  );
  return true;
}

/** 項目の中で改行する。続きは、記号の後ろの文字の位置にそろえる */
function breakLine(view: EditorView) {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (state.readOnly || ranges.length > 1 || isRaw(state, main.from)) return false;
  const line = state.doc.lineAt(main.from);
  const pad = continuation(linesOf(state), line.number - 1);
  if (!pad || main.from - line.from < pad.length) return false;
  view.dispatch({ changes: { from: main.from, to: main.to, insert: `\n${pad}` }, selection: { anchor: main.from + 1 + pad.length }, scrollIntoView: true, userEvent: "input" });
  return true;
}

/** 行を消したら、残った番号を詰める。1回の取り消しで一緒に戻る */
const tidyNumbers = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent("delete") || tr.isUserEvent("delete.dedent")) return tr;
  let at = -1;
  tr.changes.iterChanges((from, to, fromB) => {
    if (tr.startState.doc.lineAt(from).number < tr.startState.doc.lineAt(to).number) at = fromB;
  });
  if (at < 0) return tr;
  const { newDoc } = tr;
  const line = newDoc.lineAt(at).number;
  // ほとんどの削除は番号と関係が無いので、近くの行だけ見て先に済ませる
  let near = false;
  for (let n = line; n <= newDoc.lines && n < line + 50 && !near; n++) near = /^\s*\d+[.)]\s/.test(newDoc.line(n).text);
  if (!near || isRaw(tr.startState, tr.startState.selection.main.from)) return tr;
  const after = newDoc.toString().split("\n");
  const changes = lineChanges(after, closeGap(linesOf(tr.startState), after, line - 1));
  return changes.length ? [tr, { changes, sequential: true }] : tr;
});

export const lists = [
  tidyNumbers,
  // 標準のキーは、項目が1つだけの時に Enter 2回で抜けられない（空行を足して続ける）ので、置き換える
  Prec.high(
    keymap.of([
      { key: "Shift-Enter", run: breakLine },
      { key: "Enter", run: leaveList },
      { key: "Enter", run: nextFromBody },
      { key: "Enter", run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
      { key: "Backspace", run: deleteMarkupBackward },
    ]),
  ),
  keymap.of([{ key: "Tab", run: deeper, shift: shallower }]),
];

/** 項目の中に、箇条書きや何行かの文を貼る。raw は貼ったままの文字で、Ctrl+Z を1回押すとそれに戻る */
export function pasteList(view: EditorView, raw: string, text: string): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  if (to > line.to || isRaw(state, from)) return false;
  const now = state.doc.replace(from, to, state.toText(""));
  const r = pasteInList(now.toString().split("\n"), line.number - 1, from - line.from, text);
  if (!r) return false;
  const plain = raw.replace(/\r\n?/g, "\n");
  view.dispatch({ changes: { from, to, insert: plain }, selection: { anchor: from + plain.length }, userEvent: "input.paste" });
  const anchor = r.lines.slice(0, r.line).reduce((n, l) => n + l.length + 1, r.col);
  // 貼った行から後ろだけを置き換える
  const upto = r.lines.join("\n");
  const tail = commonTail(view.state.doc.toString(), upto, line.from);
  view.dispatch({ changes: { from: line.from, to: view.state.doc.length - tail, insert: upto.slice(line.from, upto.length - tail) }, selection: { anchor }, annotations: isolateHistory.of("full"), scrollIntoView: true, userEvent: "input" });
  return true;
}

function commonTail(a: string, b: string, from: number) {
  let n = 0;
  while (n < Math.min(a.length, b.length) - from && a.charCodeAt(a.length - 1 - n) === b.charCodeAt(b.length - 1 - n)) n++;
  return n;
}
