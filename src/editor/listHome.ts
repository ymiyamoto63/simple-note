import { EditorSelection, type SelectionRange } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";

/** 行の先頭の、箇条書き・番号・チェックの記号 */
const MARK = /^[\s>]*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;

/** 行頭への移動先。まず文字の先頭、そこでもう一度押すと記号の前。箇条書きでない行と、折り返した2行目以降は普段どおり */
function target(view: EditorView, r: SelectionRange): number {
  const line = view.state.doc.lineAt(r.head);
  const mark = MARK.exec(line.text);
  const usual = view.moveToLineBoundary(r, false).head;
  if (!mark) return usual;
  const start = line.from + mark[0].length;
  if (r.head <= start) return r.head === start ? line.from : usual;
  return Math.max(usual, start);
}

const home = (extend: boolean) => (view: EditorView) => {
  const { state } = view;
  if (!state.selection.ranges.some((r) => MARK.test(state.doc.lineAt(r.head).text))) return false;
  const ranges = state.selection.ranges.map((r) => {
    const to = target(view, r);
    return extend ? EditorSelection.range(r.anchor, to) : EditorSelection.cursor(to, 1);
  });
  view.dispatch({ selection: EditorSelection.create(ranges, state.selection.mainIndex), scrollIntoView: true, userEvent: "select" });
  return true;
};

/** 箇条書きの記号は隠れているので、行頭へ動いてそのまま打った文字が記号の前に入らないようにする */
export const listHome = keymap.of([
  { key: "Home", run: home(false), shift: home(true) },
  { mac: "Cmd-ArrowLeft", run: home(false), shift: home(true) },
]);
