import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { okfRange } from "./okf";
import { wordRange } from "./words";

/**
 * 同じ言葉をまとめて直す（Ctrl+D）。1回目はカーソルのある語を選び、押すたびに次の同じ言葉も選ぶ。
 * CodeMirror の物は「語が丸ごと同じ」所しか選ばないことがあり、語を空白で区切らない日本語では選ばれたり選ばれなかったりする
 */
function selectNext(view: EditorView) {
  const { state } = view;
  const { selection } = state;
  if (selection.ranges.some((r) => r.empty)) {
    const ranges = selection.ranges.map((r) => {
      const w = r.empty ? wordRange(state, { pos: r.head, assoc: r.assoc || 1 }) : r;
      return EditorSelection.range(w.from, w.to);
    });
    view.dispatch({ selection: EditorSelection.create(ranges, selection.mainIndex), userEvent: "select" });
    return true;
  }
  const word = state.sliceDoc(selection.main.from, selection.main.to);
  if (!word.trim() || selection.ranges.some((r) => state.sliceDoc(r.from, r.to) !== word)) return true;
  const text = state.doc.toString();
  const start = okfRange(state.doc)?.body ?? 0;
  const taken = new Set(selection.ranges.map((r) => r.from));
  const free = (at: number) => at >= start && !selection.ranges.some((r) => at < r.to && at + word.length > r.from);
  // 最後に選んだ所の後ろから探し、終わりまで行ったら先頭に戻る
  const next = (from: number, to: number) => {
    for (let at = text.indexOf(word, from); at >= 0 && at < to; at = text.indexOf(word, at + word.length)) if (!taken.has(at) && free(at)) return at;
    return null;
  };
  const at = next(selection.main.to, text.length) ?? next(start, selection.main.from);
  if (at === null) return true;
  view.dispatch({ selection: selection.addRange(EditorSelection.range(at, at + word.length)), effects: EditorView.scrollIntoView(at), userEvent: "select" });
  return true;
}

/**
 * 日本語の変換は、変換している行の中のほかのカーソルには入らない（書き換えると変換が途切れるため）。変換を終えた時に、残りの所へも同じ文字を入れる
 */
const composeAll = ViewPlugin.define((view: EditorView) => {
  type Span = { from: number; to: number };
  let now: { word: string; main: Span; rest: Span[] } | null = null;
  let timer = 0;
  const map = (s: Span, u: ViewUpdate) => ({ from: u.changes.mapPos(s.from, -1), to: u.changes.mapPos(s.to, 1) });
  const start = () => {
    const { ranges, main } = view.state.selection;
    clearTimeout(timer);
    now = ranges.length > 1 ? { word: view.state.sliceDoc(main.from, main.to), main, rest: ranges.filter((r) => r !== main) } : null;
  };
  const end = () => {
    timer = window.setTimeout(() => {
      const c = now;
      now = null;
      if (!c || view.composing) return;
      const { state } = view;
      const text = state.sliceDoc(c.main.from, c.main.to);
      const left = c.rest.filter((r) => state.sliceDoc(r.from, r.to) === c.word);
      if (text === c.word || !left.length) return;
      const changes = state.changes(left.map((r) => ({ ...r, insert: text })));
      const ends = [...c.rest, c.main].map((r) => EditorSelection.cursor(changes.mapPos(r.to, 1)));
      view.dispatch({ changes, selection: EditorSelection.create(ends, ends.length - 1), userEvent: "input.type" });
    });
  };
  view.contentDOM.addEventListener("compositionstart", start);
  view.contentDOM.addEventListener("compositionend", end);
  return {
    update(u) {
      if (now && u.docChanged) now = { word: now.word, main: map(now.main, u), rest: now.rest.map((r) => map(r, u)) };
    },
    destroy() {
      clearTimeout(timer);
      view.contentDOM.removeEventListener("compositionstart", start);
      view.contentDOM.removeEventListener("compositionend", end);
    },
  };
});

export const sameWords = [
  composeAll,
  EditorState.allowMultipleSelections.of(true),
  // Ctrl+クリックはリンクを開くのに使う
  EditorView.clickAddsSelectionRange.of((e) => e.altKey && !e.ctrlKey && !e.metaKey),
  keymap.of([{ key: "Mod-d", run: selectNext, preventDefault: true }]),
];
