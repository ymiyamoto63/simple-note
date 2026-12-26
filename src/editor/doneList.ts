import { undo } from "@codemirror/commands";
import type { EditorState, Range, StateEffect } from "@codemirror/state";
import { Decoration, type EditorView, WidgetType } from "@codemirror/view";
import { isRun } from "../../shared/tasks";
import { type CheckList, checkLists, DONE_KEY, doneRuns } from "../note/doneList";
import { popMenu } from "../kit/popMenu";
import { toast } from "../kit/toast";
import { stampLine } from "../features/runs/domain/runs";
import { envOf } from "./env";
import { setToggle, toggleOpen } from "./toggles";

/**
 * チェックリストの、済んだ項目を隠す。隠しているかはトグルの開閉と同じ所に、人ごと・端末ごとに覚える（本文は変えない）
 */
const listsIn = (state: EditorState) => checkLists((i) => state.doc.line(i + 1).text, state.doc.lines);
const isHidden = (state: EditorState, key: string) => state.field(toggleOpen, false)?.[key] === false;
const anyHidden = (state: EditorState) => Object.entries(state.field(toggleOpen, false) ?? {}).some(([k, open]) => !open && k.startsWith(DONE_KEY));

/** 隠しているリストの上に出す帯 */
class DoneBar extends WidgetType {
  constructor(readonly list: CheckList, readonly count: number) {
    super();
  }
  eq(o: DoneBar) {
    return o.list.key === this.list.key && o.count === this.count && o.list.done === this.list.done && o.list.total === this.list.total;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-done-bar";
    const text = document.createElement("span");
    text.textContent = `${this.list.done}/${this.list.total} 完了・済んだ${this.count}件を隠しています`;
    const show = document.createElement("button");
    show.type = "button";
    show.textContent = "見せる";
    show.onmousedown = (e) => e.preventDefault();
    show.onclick = () => view.dispatch({ effects: setToggle.of({ key: this.list.key, open: true }) });
    el.append(text, show);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** blocks.ts に渡す飾り。カーソルのある項目は隠さない */
export function doneDeco(state: EditorState, inside: (from: number, to: number) => boolean, collapsed: (pos: number) => boolean): Range<Decoration>[] {
  if (!anyHidden(state)) return [];
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  for (const list of listsIn(state)) {
    const from = doc.line(list.first + 1).from;
    if (!isHidden(state, list.key) || collapsed(from)) continue;
    let count = 0;
    for (const run of doneRuns((i) => doc.line(i + 1).text, list)) {
      const [a, b] = [doc.line(run.from + 1).from, doc.line(run.to + 1).to];
      if (inside(a, b)) continue;
      count += run.count;
      out.push(Decoration.replace({ block: true }).range(a, b));
    }
    if (count) out.push(Decoration.widget({ widget: new DoneBar(list, count), block: true, side: -1 }).range(from));
  }
  return out;
}

/** 進み具合を描く時、帯の方に出しているので描かなくてよいリストの行 */
export function hiddenLists(state: EditorState): Set<number> {
  if (!anyHidden(state)) return new Set();
  return new Set(listsIn(state).filter((l) => l.done && isHidden(state, l.key)).map((l) => l.first));
}

/** pos が隠した項目の中なら、見せる指示 */
export function revealDone(state: EditorState, pos: number): StateEffect<unknown>[] {
  if (!anyHidden(state)) return [];
  const line = state.doc.lineAt(pos).number - 1;
  return listsIn(state)
    .filter((l) => isHidden(state, l.key) && l.first <= line && line <= l.to)
    .map((l) => setToggle.of({ key: l.key, open: true }));
}

/** 進み具合を押した時のメニュー */
export function openListMenu(view: EditorView, near: HTMLElement) {
  const line = view.state.doc.lineAt(view.posAtDOM(near)).number - 1;
  const list = listsIn(view.state).find((l) => l.first <= line && line <= l.to);
  if (!list?.done) return;
  popMenu(near.getBoundingClientRect(), "チェックリスト", [
    { label: "済んだ項目を隠す", run: () => hideDone(view, list.key) },
    { label: `チェックをすべて外す（${list.done}件）`, run: () => uncheckAll(view, list.key) },
  ]);
}

function hideDone(view: EditorView, key: string) {
  const list = listsIn(view.state).find((l) => l.key === key);
  if (!list) return;
  if (!doneRuns((i) => view.state.doc.line(i + 1).text, list).length) return toast("済んだ項目の下に、終わっていない項目があるので隠せません");
  view.dispatch({ effects: setToggle.of({ key, open: false }) });
}

function uncheckAll(view: EditorView, key: string) {
  const { state } = view;
  // メニューを出している間に、ほかの人が書き換えているかもしれない
  const list = listsIn(state).find((l) => l.key === key);
  if (!list || state.readOnly) return;
  const run = isRun(state.doc.sliceString(0, 2000));
  const changes: { from: number; to: number; insert: string }[] = [];
  for (let n = list.first; n <= list.to; n++) {
    const line = state.doc.line(n + 1);
    const [, head] = /^([\s>]*(?:[-*+]|\d+[.)])\s+\[)[xX]\](?=\s|$)/.exec(line.text) ?? [];
    if (head === undefined) continue;
    const at = line.from + head.length;
    if (run) changes.push({ from: line.from, to: line.to, insert: stampLine(`${head} ${line.text.slice(head.length + 1)}`, envOf(state).me()) });
    else changes.push({ from: at, to: at + 1, insert: " " });
  }
  view.dispatch({ changes, userEvent: "input" });
  const after = view.state.doc;
  toast(`チェックを${changes.length}件外しました`, {
    label: "元に戻す",
    run: () => (view.dom.isConnected && view.state.doc.eq(after) ? undo(view) : toast("その後に本文が変わったので、ここからは戻せません")),
  });
}
