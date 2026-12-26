import { type EditorState, EditorSelection, type SelectionRange } from "@codemirror/state";
import { type Command, EditorView, keymap } from "@codemirror/view";
import { wordAt, wordStop } from "../note/words";

/**
 * ダブルクリック・Ctrl+←→・Ctrl+Backspace を、日本語でも単語ごとに働かせる。
 * CodeMirror は空白と記号でしか区切らないので、そのままだと1文がまるごと1語になる。
 * 日本語が関わらない時は何もせず、標準の動きに任せる。
 */
function stopFrom(view: EditorView, range: SelectionRange, forward: boolean): number | null {
  const limit = view.moveByGroup(EditorSelection.cursor(range.head), forward).head;
  const line = view.state.doc.lineAt(range.head);
  if (limit < line.from || limit > line.to) return null;
  const stop = line.from + wordStop(line.text, range.head - line.from, limit - line.from);
  return stop === limit ? null : stop;
}

const move =
  (forward: boolean, extend: boolean): Command =>
  (view) => {
    const { selection } = view.state;
    if (!extend && selection.ranges.some((r) => !r.empty)) return false;
    const stops = selection.ranges.map((r) => stopFrom(view, r, forward));
    if (stops.every((s) => s === null)) return false;
    const ranges = selection.ranges.map((r, i) => {
      const head = stops[i] ?? view.moveByGroup(r, forward).head;
      return extend ? EditorSelection.range(r.anchor, head) : EditorSelection.cursor(head, forward ? -1 : 1);
    });
    view.dispatch({ selection: EditorSelection.create(ranges, selection.mainIndex), scrollIntoView: true, userEvent: "select" });
    return true;
  };

const remove =
  (forward: boolean): Command =>
  (view) => {
    const { selection, readOnly } = view.state;
    // カーソルが複数の時は、標準の動きに任せる
    if (readOnly || selection.ranges.length > 1 || !selection.main.empty) return false;
    const { head } = selection.main;
    const stop = stopFrom(view, selection.main, forward);
    if (stop === null) return false;
    view.dispatch({ changes: { from: Math.min(head, stop), to: Math.max(head, stop) }, scrollIntoView: true, userEvent: forward ? "delete.forward" : "delete.backward" });
    return true;
  };

type Spot = { pos: number; assoc: number };
export function wordRange(state: EditorState, { pos, assoc }: Spot) {
  const line = state.doc.lineAt(pos);
  const w = wordAt(line.text, pos - line.from, assoc);
  return w ? { from: line.from + w.from, to: line.from + w.to } : (state.wordAt(pos) ?? { from: pos, to: pos });
}

/** ダブルクリック。押したまま動かすと、単語ごとに広がる */
const doubleClick = EditorView.mouseSelectionStyle.of((view, e) => {
  if (e.detail !== 2 || e.button !== 0) return null;
  const spot = (ev: MouseEvent) => view.posAndSideAtCoords({ x: ev.clientX, y: ev.clientY }, false);
  const start = spot(e);
  const line = view.state.doc.lineAt(start.pos);
  if (!wordAt(line.text, start.pos - line.from, start.assoc)) return null;
  const before = view.state.selection;
  return {
    update(u) {
      if (u.docChanged) start.pos = u.changes.mapPos(start.pos);
    },
    get(ev, extend, multiple) {
      const a = wordRange(view.state, start);
      const b = wordRange(view.state, spot(ev));
      const range = b.from < a.from ? EditorSelection.range(a.to, b.from) : EditorSelection.range(a.from, Math.max(a.to, b.to));
      if (extend) return before.replaceRange(before.main.extend(range.from, range.to));
      return multiple ? before.addRange(range) : EditorSelection.single(range.anchor, range.head);
    },
  };
});

export const japaneseWords = [
  doubleClick,
  keymap.of([
    { key: "Mod-ArrowLeft", mac: "Alt-ArrowLeft", run: move(false, false), shift: move(false, true) },
    { key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: move(true, false), shift: move(true, true) },
    { key: "Mod-Backspace", mac: "Alt-Backspace", run: remove(false) },
    { key: "Mod-Delete", mac: "Alt-Delete", run: remove(true) },
  ]),
];
