import { getSearchQuery, searchPanelOpen, setSearchQuery } from "@codemirror/search";
import { EditorState, StateEffect, StateField, Text, type Transaction } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { cellAt, openCell } from "../features/tables/editor/tableEdit";
import { revealEffects } from "./toggles";

/**
 * ページ内検索（Ctrl+F）で、描いた表の中の一致にも色を付け、表のまま見せる。閉じたトグルの中なら開く。
 * 表は本文の文字がそのまま描かれていないので、CodeMirror の色付けは届かない。描いてあるセルの文字から探し、
 * 表には手を入れずに色を重ねる（CSS Custom Highlight。使えないブラウザでは、今の一致のセルに枠だけ付く）
 */
const showRaw = StateEffect.define<null>();
const moves = (tr: Transaction) => (tr.isUserEvent("select.search") && !tr.isUserEvent("select.search.matches")) || tr.isUserEvent("input.replace");

/** 今の選択が、検索で動いた物か。そうなら、表を Markdown の記号に戻さない */
export const foundHere = StateField.define<boolean>({
  create: () => false,
  update(v, tr) {
    if (!searchPanelOpen(tr.state) || tr.effects.some((e) => e.is(showRaw))) return false;
    return tr.selection ? moves(tr) : v;
  },
});

const openToggles = EditorState.transactionExtender.of((tr) => {
  if (!tr.selection || !moves(tr) || tr.docChanged) return null;
  const effects = revealEffects(tr.startState, tr.selection.main.from);
  return effects.length > 1 ? { effects } : null; // 1つは peek だけ
});

/** セルに描いてある文字と、その場所。並べ替えの印やボタンは除く */
function cellText(cell: HTMLElement) {
  const nodes: { node: globalThis.Text; at: number }[] = [];
  let text = "";
  const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!(n instanceof globalThis.Text) || n.parentElement?.closest("button, .cm-sort-mark, .cm-group-count, .cm-past-now")) continue;
    nodes.push({ node: n, at: text.length });
    text += n.data;
  }
  const rangeOf = (from: number, to: number) => {
    const start = nodes.filter((n) => n.at <= from).at(-1);
    const end = nodes.filter((n) => n.at < to).at(-1);
    if (!start || !end) return null;
    const r = new Range();
    r.setStart(start.node, from - start.at);
    r.setEnd(end.node, to - end.at);
    return r;
  };
  return { text, rangeOf };
}

const canPaint = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight === "function";
const paint = (all: Range[], now: Range | null) => {
  if (!canPaint) return;
  if (!all.length && !now) {
    CSS.highlights.delete("find");
    CSS.highlights.delete("find-now");
    return;
  }
  CSS.highlights.set("find", new Highlight(...all));
  const front = new Highlight(...(now ? [now] : []));
  front.priority = 1;
  CSS.highlights.set("find-now", front);
};

const painter = ViewPlugin.define((view: EditorView) => {
  let frame = 0;
  let marked: HTMLElement | null = null;
  /** 今の一致を見える所へ出すまで、描かれるのを待つ残りの回数 */
  let seek = 0;

  const matches = (text: string) => {
    const out: { from: number; to: number }[] = [];
    if (!text) return out;
    const c = getSearchQuery(view.state).getCursor(Text.of(text.split("\n")));
    for (let r = c.next(); !r.done; r = c.next()) if (r.value.to > r.value.from) out.push({ from: r.value.from, to: r.value.to });
    return out;
  };

  const run = () => {
    frame = 0;
    marked?.classList.remove("is-found");
    marked = null;
    const { state } = view;
    if (!searchPanelOpen(state) || !getSearchQuery(state).valid) return paint([], null);
    const all: Range[] = [];
    for (const cell of view.contentDOM.querySelectorAll<HTMLElement>(".cm-table [data-r]:not(.is-editing):not(.is-auto)")) {
      const { text, rangeOf } = cellText(cell);
      for (const m of matches(text)) {
        const r = rangeOf(m.from, m.to);
        if (r) all.push(r);
      }
    }
    let now: Range | null = null;
    if (state.field(foundHere)) {
      const { from } = state.selection.main;
      const at = cellAt(view, from);
      if (!at) {
        if (seek-- > 0) later();
      } else if (!at.cell?.offsetParent) {
        // 絞り込みや予定表で、その行が見えていない
        view.dispatch({ effects: showRaw.of(null) });
        return;
      } else {
        marked = at.cell;
        marked.classList.add("is-found");
        const nth = matches(state.sliceDoc(at.from, from)).length;
        const { text, rangeOf } = cellText(at.cell);
        const m = matches(text)[nth];
        now = m ? rangeOf(m.from, m.to) : null;
        if (seek > 0) {
          seek = 0;
          const r = marked.getBoundingClientRect();
          // 上は帯、下は検索の欄に隠れない所
          if (r.top < 64 || r.bottom > innerHeight - 110) marked.scrollIntoView({ block: "center", inline: "nearest" });
          else marked.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }
    }
    paint(all, now);
  };
  const later = () => {
    frame ||= requestAnimationFrame(run);
  };

  /** 検索を閉じた時。一致が表の中なら、そのセルを書けるようにする（本文のカーソルは、見えない表の中に残さない） */
  const editCell = ({ line, last, col }: { line: number; last: number; col: number }) => {
    if (searchPanelOpen(view.state) || last > view.state.doc.lines) return;
    const { doc } = view.state;
    view.dispatch({ selection: { anchor: last < doc.lines ? doc.line(last + 1).from : 0 } });
    openCell(view, line, col);
  };

  return {
    update(u: ViewUpdate) {
      const was = searchPanelOpen(u.startState);
      const is = searchPanelOpen(u.state);
      if (was && !is && u.startState.field(foundHere)) {
        // 閉じると表は記号に戻るので、描いてあるうちに調べておく
        const at = cellAt(view, u.state.selection.main.from);
        if (at) setTimeout(editCell, 0, at);
      }
      if (u.transactions.some((tr) => tr.selection && moves(tr))) seek = 10;
      if (was !== is || (is && (u.docChanged || u.selectionSet || u.viewportChanged || u.geometryChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(setSearchQuery)))))) later();
    },
    destroy() {
      cancelAnimationFrame(frame);
      paint([], null);
    },
  };
});

export const findInBlocks = [foundHere, openToggles, painter];
