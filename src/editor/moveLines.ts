import { type EditorView, keymap } from "@codemirror/view";
import { EditorSelection } from "@codemirror/state";
import { type Move, moveItem } from "../note/moveItem";
import { moveSectionTo, swapSection } from "../note/moveSection";
import { inCodeBlock } from "./inCode";
import { foldAgain, foldedHeadings } from "./openState";

/** 行 first（0 始まり）から始まる物を動かす。カーソルは、動かした物と一緒に動く */
function apply(view: EditorView, m: Move, first: number) {
  const { doc } = view.state;
  const from = doc.line(m.from + 1).from;
  const old = doc.line(first + 1).from;
  const start = from + m.next.slice(0, m.moved - m.from).reduce((n, l) => n + l.length + 1, 0);
  const changes = view.state.changes({ from, to: doc.line(m.to + 1).to, insert: m.next.join("\n") });
  const to = (pos: number) => Math.min(changes.newLength, start + pos - old);
  return { changes, to, folded: foldAgain(changes.apply(doc), foldedHeadings(view.state)) };
}

const move = (dir: -1 | 1) => (view: EditorView) => {
  const { doc, selection } = view.state;
  const { main } = selection;
  if (selection.ranges.length > 1 || view.state.readOnly || inCodeBlock(view.state, main.from)) return false;
  const first = doc.lineAt(main.from);
  const last = doc.lineAt(main.to);
  // 見出しの行だけを選んでいれば、その節を中身ごと
  const section = first.number === last.number && /^#{1,6}\s/.test(first.text) ? swapSection(doc.toString(), first.number, dir) : null;
  const m = section ?? moveItem((i) => doc.line(i + 1).text, doc.lines, first.number - 1, last.number - 1, dir);
  if (!m) return false;
  if (m === "stay") return true;
  const { changes, to, folded } = apply(view, m, first.number - 1);
  view.dispatch({ changes, selection: EditorSelection.single(to(main.anchor), to(main.head)), effects: folded, scrollIntoView: true, userEvent: "move.line" });
  return true;
};

/** 目次から、line の見出しの節を before 行目の前へ動かす。動いたら true */
export function moveSection(view: EditorView, line: number, before: number): boolean {
  const m = moveSectionTo(view.state.doc.toString(), line, before);
  if (!m || m === "stay") return false;
  const { changes, folded } = apply(view, m, line - 1);
  view.dispatch({ changes, effects: folded, userEvent: "move.line" });
  return true;
}

/** Alt+↑↓。見出しは中身ごと、箇条書きは下の項目ごと、それ以外は標準の動き（1行ずつ）に任せる */
export const moveLines = keymap.of([
  { key: "Alt-ArrowUp", run: move(-1) },
  { key: "Alt-ArrowDown", run: move(1) },
]);
