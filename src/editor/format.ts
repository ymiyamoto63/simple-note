import { EditorSelection } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { ITEMS, runItem, setLinePrefix } from "./complete";
import { deeper, shallower } from "./lists";
import { okfRange } from "./okf";
import { inCodeBlock } from "./inCode";
import { flipTask } from "./widgets";

/** 囲む記号。** 太字・* 斜体・~~ 取り消し線・` コード・== 強調 */
export type Mark = "**" | "*" | "~~" | "`" | "==";

/** 前後に続く記号の数で、今その飾りが付いているかを見る（* は、** が太字、* が斜体、*** が両方） */
const has = (n: number, mark: Mark) => (mark === "*" ? n === 1 || n >= 3 : n >= mark.length);
const runAfter = (s: string, mark: Mark) => s.length - s.replace(RUN[mark[0] ?? ""]?.[0] ?? "", "").length;
const runBefore = (s: string, mark: Mark) => s.length - s.replace(RUN[mark[0] ?? ""]?.[1] ?? "", "").length;
const RUN: Record<string, [RegExp, RegExp]> = { "*": [/^\*+/, /\*+$/], "~": [/^~+/, /~+$/], "`": [/^`+/, /`+$/], "=": [/^=+/, /=+$/] };
/** 行頭の記号（- や ##） */
const markerLength = (s: string) => /^\s*(?:#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )?/.exec(s)?.[0].length ?? 0;

/** 選んだ所を ** や * で囲む。もう付いていれば外す。選んでいなければ、間にカーソルを置く */
export function toggleMark(view: EditorView, mark: Mark) {
  const { state } = view;
  const n = mark.length;
  view.dispatch(
    state.changeByRange((r) => {
      const line = state.doc.lineAt(r.from);
      const oneLine = r.to <= line.to;
      if (r.empty) {
        const before = runBefore(line.text.slice(0, r.from - line.from), mark);
        const after = runAfter(line.text.slice(r.from - line.from), mark);
        // 囲みの終わりで押したら外へ出る。空の囲みなら消す
        if (has(after, mark)) {
          if (has(before, mark)) return { changes: { from: r.from - n, to: r.from + n }, range: EditorSelection.cursor(r.from - n) };
          return { range: EditorSelection.cursor(r.from + n) };
        }
        return { changes: { from: r.from, insert: mark + mark }, range: EditorSelection.cursor(r.from + n) };
      }
      if (!oneLine) {
        // 囲みは行をまたげないので、行ごとに付ける。行頭の記号（- や ##）は外に残す
        const changes = [];
        for (let l = line; ; l = state.doc.line(l.number + 1)) {
          const head = l.from + markerLength(l.text);
          const from = Math.max(r.from, head);
          const to = Math.min(r.to, l.from + l.text.trimEnd().length);
          if (to > from) changes.push({ from, insert: mark }, { from: to, insert: mark });
          if (l.to >= r.to) break;
        }
        const set = state.changes(changes);
        return { changes: set, range: EditorSelection.range(set.mapPos(r.from, -1), set.mapPos(r.to, 1)) };
      }
      // 前後の空白は囲みの外に出す（「** 語 **」は太字にならない）
      const text = state.sliceDoc(r.from, r.to);
      if (!text.trim()) return { range: r };
      const from = r.from + text.length - text.trimStart().length;
      const to = r.to - (text.length - text.trimEnd().length);
      const inner = state.sliceDoc(from, to);
      if (inner.length > n * 2 && has(runAfter(inner, mark), mark) && has(runBefore(inner, mark), mark))
        return { changes: [{ from, to: from + n }, { from: to - n, to }], range: EditorSelection.range(from, to - n * 2) };
      if (has(runBefore(line.text.slice(0, from - line.from), mark), mark) && has(runAfter(line.text.slice(to - line.from), mark), mark))
        return { changes: [{ from: from - n, to: from }, { from: to, to: to + n }], range: EditorSelection.range(from - n, to - n) };
      return { changes: [{ from, insert: mark }, { from: to, insert: mark }], range: EditorSelection.range(from + n, to + n) };
    }),
    { scrollIntoView: true, userEvent: "input" },
  );
  return true;
}

const formatKeys = keymap.of([
  { key: "Mod-b", run: (v) => toggleMark(v, "**") },
  { key: "Mod-i", run: (v) => toggleMark(v, "*") },
  { key: "Mod-Shift-x", run: (v) => toggleMark(v, "~~") },
  { key: "Mod-e", run: (v) => toggleMark(v, "`") },
  { key: "Mod-Enter", run: toggleTasks },
]);

/** 選んだ行のチェックを付ける。全部付いていれば外す。チェックの無い行なら何もしない */
function toggleTasks(view: EditorView) {
  const { doc, selection } = view.state;
  if (inCodeBlock(view.state, selection.main.from)) return false;
  const boxes: { pos: number; on: boolean }[] = [];
  for (let n = doc.lineAt(selection.main.from).number; n <= doc.lineAt(selection.main.to).number; n++) {
    const line = doc.line(n);
    const m = /^([\s>]*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](?=\s|$)/.exec(line.text);
    if (m) boxes.push({ pos: line.from + (m[1]?.length ?? 0), on: m[2] !== " " });
  }
  if (!boxes.length) return false;
  const off = boxes.every((b) => b.on);
  // 下から直せば、上の行の位置はずれない
  for (const b of boxes.reverse()) if (b.on === off) flipTask(view, b.pos, b.on);
  return true;
}

/** 文字を選んで打つと、消さずに囲む記号 */
const WRAP: Record<string, Mark> = { "`": "`", "~": "~~", "*": "*" };
const wrapTyped = EditorView.inputHandler.of((view, _from, _to, text) => {
  const mark = WRAP[text];
  const { state } = view;
  const { main, ranges } = state.selection;
  if (!mark || view.composing || state.readOnly || main.empty || ranges.length > 1 || inCodeBlock(state, main.from) || main.from < (okfRange(state.doc)?.body ?? 0)) return false;
  if (!state.sliceDoc(main.from, main.to).trim()) return false;
  // * は続けて打つと ** になる。~~ と ` は、もう囲んであればそのまま
  if (mark !== "*") {
    const out = runBefore(state.sliceDoc(state.doc.lineAt(main.from).from, main.from), mark);
    if (!has(out, mark)) toggleMark(view, mark);
    return true;
  }
  if (state.doc.lineAt(main.from).to < main.to) return toggleMark(view, mark);
  view.dispatch({ changes: [{ from: main.from, insert: mark }, { from: main.to, insert: mark }], selection: { anchor: main.anchor + 1, head: main.head + 1 }, userEvent: "input" });
  return true;
});
export const formatting = [formatKeys, wrapTyped];

const insert = (label: string) => (v: EditorView) => {
  const item = ITEMS.find((it) => it.label === label);
  if (item) runItem(item, v);
};
/** 本文の取り消し。左右に並べている時も、記録のある側に働く（PageView が受ける） */
const history = (back: boolean) => () => dispatchEvent(new CustomEvent("edit-undo", { detail: back }));

/** スマホの書式バー（features/page/FormatBar.tsx）のボタン。よく使う順で、入りきらない分は横に送る */
export const FORMATS: { label: string; run: (view: EditorView) => unknown }[] = [
  { label: "元に戻す", run: history(true) },
  { label: "見出し", run: (v) => setLinePrefix(v, "## ") },
  { label: "チェック", run: (v) => setLinePrefix(v, "- [ ] ") },
  { label: "箇条書き", run: (v) => setLinePrefix(v, "- ") },
  { label: "番号", run: (v) => setLinePrefix(v, "1. ") },
  { label: "太字", run: (v) => toggleMark(v, "**") },
  { label: "リンク", run: insert("ページリンク") },
  { label: "画像", run: insert("画像・ファイル") },
  { label: "字下げ", run: deeper },
  { label: "字上げ", run: shallower },
  { label: "強調", run: (v) => toggleMark(v, "==") },
  { label: "期限", run: insert("期限") },
  { label: "やり直す", run: history(false) },
];
