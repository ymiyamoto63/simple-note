import { type EditorView, keymap } from "@codemirror/view";
import { EditorSelection } from "@codemirror/state";
import { moveItem } from "../note/moveItem";
import { inCodeBlock } from "./inCode";

const move = (dir: -1 | 1) => (view: EditorView) => {
  const { doc, selection } = view.state;
  const { main } = selection;
  if (selection.ranges.length > 1 || view.state.readOnly || inCodeBlock(view.state, main.from)) return false;
  const first = doc.lineAt(main.from);
  const last = doc.lineAt(main.to);
  const m = moveItem((i) => doc.line(i + 1).text, doc.lines, first.number - 1, last.number - 1, dir);
  if (!m) return false;
  if (m === "stay") return true;
  const from = doc.line(m.from + 1).from;
  const start = from + m.next.slice(0, m.moved - m.from).reduce((n, l) => n + l.length + 1, 0);
  const to = (pos: number) => start + pos - first.from;
  view.dispatch({
    changes: { from, to: doc.line(m.to + 1).to, insert: m.next.join("\n") },
    selection: EditorSelection.single(to(main.anchor), to(main.head)),
    scrollIntoView: true,
    userEvent: "move.line",
  });
  return true;
};

/** Alt+↑↓。箇条書きは下の項目ごと、それ以外は標準の動き（1行ずつ）に任せる */
export const moveLines = keymap.of([
  { key: "Alt-ArrowUp", run: move(-1) },
  { key: "Alt-ArrowDown", run: move(1) },
]);
