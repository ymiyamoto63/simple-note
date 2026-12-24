import { indentLess, indentMore } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { setLinePrefix } from "./complete";

/** 前後に続く * の数で、今その飾りが付いているかを見る（** は太字、* は斜体、*** は両方） */
const has = (stars: number, mark: string) => (mark === "**" ? stars >= 2 : stars === 1 || stars >= 3);
const starsAfter = (s: string) => /^\**/.exec(s)?.[0].length ?? 0;
const starsBefore = (s: string) => /\**$/.exec(s)?.[0].length ?? 0;
/** 行頭の記号（- や ##） */
const markerLength = (s: string) => /^\s*(?:#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )?/.exec(s)?.[0].length ?? 0;

/** 選んだ所を ** や * で囲む。もう付いていれば外す。選んでいなければ、間にカーソルを置く */
export function toggleMark(view: EditorView, mark: "**" | "*") {
  const { state } = view;
  const n = mark.length;
  view.dispatch(
    state.changeByRange((r) => {
      const line = state.doc.lineAt(r.from);
      const oneLine = r.to <= line.to;
      if (r.empty) {
        const before = starsBefore(line.text.slice(0, r.from - line.from));
        const after = starsAfter(line.text.slice(r.from - line.from));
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
      if (inner.length > n * 2 && has(starsAfter(inner), mark) && has(starsBefore(inner), mark))
        return { changes: [{ from, to: from + n }, { from: to - n, to }], range: EditorSelection.range(from, to - n * 2) };
      if (has(starsBefore(line.text.slice(0, from - line.from)), mark) && has(starsAfter(line.text.slice(to - line.from)), mark))
        return { changes: [{ from: from - n, to: from }, { from: to, to: to + n }], range: EditorSelection.range(from - n, to - n) };
      return { changes: [{ from, insert: mark }, { from: to, insert: mark }], range: EditorSelection.range(from + n, to + n) };
    }),
    { scrollIntoView: true, userEvent: "input" },
  );
  return true;
}

export const formatKeys = keymap.of([
  { key: "Mod-b", run: (v) => toggleMark(v, "**") },
  { key: "Mod-i", run: (v) => toggleMark(v, "*") },
]);

/** スマホの書式バー（ui/FormatBar.tsx）のボタン */
export const FORMATS: { label: string; run: (view: EditorView) => unknown }[] = [
  { label: "見出し", run: (v) => setLinePrefix(v, "## ") },
  { label: "チェック", run: (v) => setLinePrefix(v, "- [ ] ") },
  { label: "箇条書き", run: (v) => setLinePrefix(v, "- ") },
  { label: "太字", run: (v) => toggleMark(v, "**") },
  { label: "字下げ", run: indentMore },
  { label: "字上げ", run: indentLess },
];
