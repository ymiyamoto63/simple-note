import { Prec, StateEffect, StateField, Transaction, type EditorState, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap } from "@codemirror/view";
import type { Range as TextRange } from "../note/find";
import type { Spot } from "../note/merge";

/**
 * 本文に重ねる印（表示だけ）。
 * - hits: 検索から開いた時の、見つかった言葉。書き始めるか Esc で消える
 * - spots: 前に見た時から変わった場所。編集しても位置は追いかける
 * 表・図・閉じたトグルは中の文字が描かれないので、blocks.ts がこの印を見て自分で色を付ける。
 */
export const setHits = StateEffect.define<TextRange[]>();
export const setSpots = StateEffect.define<Spot[]>();

type Marks = { hits: DecorationSet; spots: DecorationSet };

const hit = Decoration.mark({ class: "cm-hit" });
const changed = Decoration.line({ class: "cm-changed" });
const removed = Decoration.line({ class: "cm-removed-here" });

function spotDeco(state: EditorState, spots: Spot[]) {
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  for (const s of spots) {
    if (!s.lines) out.push(removed.range(doc.line(Math.min(s.line, doc.lines)).from));
    for (let l = s.line; l < s.line + s.lines && l <= doc.lines; l++) out.push(changed.range(doc.line(l).from));
  }
  return Decoration.set(out, true);
}

export const marksField = StateField.define<Marks>({
  create: () => ({ hits: Decoration.none, spots: Decoration.none }),
  update(v, tr) {
    if (tr.docChanged) {
      const own = !tr.annotation(Transaction.remote);
      v = { hits: own ? Decoration.none : v.hits.map(tr.changes), spots: v.spots.map(tr.changes) };
    }
    for (const e of tr.effects) {
      if (e.is(setHits)) v = { ...v, hits: Decoration.set(e.value.filter((r) => r.to > r.from && r.to <= tr.state.doc.length).map((r) => hit.range(r.from, r.to)), true) };
      if (e.is(setSpots)) v = { ...v, spots: spotDeco(tr.state, e.value) };
    }
    return v;
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.hits), EditorView.decorations.from(f, (v) => v.spots)],
});

const starts = (set: DecorationSet, from: number, to: number, only?: Decoration) => {
  const out: number[] = [];
  set.between(from, to, (a, _b, d) => void ((!only || d.eq(only)) && out.push(a)));
  return out;
};
/** from〜to にある印の位置（from からの相対）。無ければ空文字。ウィジェットの比較に使えるよう文字列にする */
export function marksIn(state: EditorState, from: number, to: number) {
  const m = state.field(marksField);
  if (!m.hits.size && !m.spots.size) return "";
  const rel = (s: DecorationSet, only?: Decoration) => starts(s, from, to, only).map((p) => p - from).join(",");
  const all = [rel(m.hits), rel(m.spots, changed), rel(m.spots, removed)];
  return all.some(Boolean) ? all.join("|") : "";
}
/** marksIn の文字列を読み戻す */
export function readMarks(s: string) {
  const [h = "", c = "", r = ""] = s.split("|");
  const nums = (x: string) => (x ? x.split(",").map(Number) : []);
  return { hits: nums(h), changed: nums(c), removed: nums(r) };
}

/** 変わった場所の先頭の位置（続いている行は1か所） */
export function spotStarts(state: EditorState): number[] {
  const out: number[] = [];
  let prev = -1;
  for (const p of starts(state.field(marksField).spots, 0, state.doc.length)) {
    const n = state.doc.lineAt(p).number;
    if (n !== prev + 1 && n !== prev) out.push(p);
    prev = n;
  }
  return out;
}

/** 印そのもの（marksField）は、描くのに使う blocks に入っている */
export const marks = [
  Prec.high(
    keymap.of([
      {
        key: "Escape",
        run: (view) => {
          if (!view.state.field(marksField).hits.size) return false;
          view.dispatch({ effects: setHits.of([]) });
          return true;
        },
      },
    ]),
  ),
];

/** 中に印（検索で見つかった言葉・変わった行）があるブロックに付けるクラス */
export function markClass(marks: string) {
  const m = readMarks(marks);
  return (m.hits.length ? " has-hit" : "") + (m.changed.length || m.removed.length ? " has-changed" : "");
}
