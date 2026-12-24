import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import { type EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, ViewPlugin } from "@codemirror/view";
import { markerFromFullwidth, nextDotLine } from "../lib/fullwidth";
import { okfRange } from "./okf";

/** コードと先頭のメタデータの中では、打ったままにする */
export function isRaw(state: EditorState, pos: number) {
  if (pos < (okfRange(state.doc)?.body ?? 0)) return true;
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (n.name === "FencedCode" || n.name === "CodeBlock") return true;
  }
  return false;
}

function convert(view: EditorView) {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (view.composing || state.readOnly || ranges.length > 1 || !main.empty) return;
  const line = state.doc.lineAt(main.head);
  const before = line.text.slice(0, main.head - line.from);
  const to = before.length <= 40 ? markerFromFullwidth(before) : null;
  if (to === null || isRaw(state, main.head)) return;
  // 打った文字とは別に戻せるようにする（Ctrl+Z 1回で全角の記号に戻る）
  view.dispatch({ changes: { from: line.from, to: main.head, insert: to }, selection: { anchor: line.from + to.length }, annotations: isolateHistory.of("full"), userEvent: "input.convert" });
}

/** 全角の「＃ 」「・ 」「１． 」を、空白を打った時に見出し・リストに変える */
const onSpace = EditorView.inputHandler.of((view, _from, _to, text, insert) => {
  if (view.composing || !/^[ 　]$/.test(text)) return false;
  view.dispatch(insert());
  convert(view);
  return true;
});

/** 変換中に書き換えると入力が壊れるので、記号と空白を続けて変換した時は、確定してから直す */
const onCommit = ViewPlugin.define(
  (view) => {
    let timer = 0;
    return {
      later() {
        clearTimeout(timer);
        timer = window.setTimeout(() => convert(view));
      },
      destroy: () => clearTimeout(timer),
    };
  },
  {
    eventObservers: {
      compositionend(e) {
        if (/[ 　]$/.test(e.data)) this.later();
      },
    },
  },
);

/** 「・」で書いた箇条書きを、Enter で続ける・終える */
const dotEnter = Prec.high(
  keymap.of([
    {
      key: "Enter",
      run(view) {
        const { main, ranges } = view.state.selection;
        if (ranges.length > 1 || !main.empty) return false;
        const line = view.state.doc.lineAt(main.head);
        const next = nextDotLine(line.text, main.head - line.from);
        if (next === null || isRaw(view.state, main.head)) return false;
        const change = next ? { from: main.head, insert: `\n${next}` } : { from: line.from, to: line.to, insert: "" };
        view.dispatch({ changes: change, selection: { anchor: next ? main.head + 1 + next.length : line.from }, scrollIntoView: true, userEvent: "input" });
        return true;
      },
    },
  ]),
);

export const fullwidthInput = [onSpace, onCommit, dotEnter];
