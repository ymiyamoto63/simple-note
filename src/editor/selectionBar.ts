import { type EditorState, StateEffect, StateField } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip, tooltips } from "@codemirror/view";
import { combo } from "../kit/util";
import { linkSelection } from "./complete";
import { envOf } from "./env";
import { type Mark, toggleMark } from "./format";
import { okfRange } from "./okf";
import { inCodeBlock } from "./inCode";

/**
 * 文字を選ぶと出る、書式の小さなバー。マウスで選んだ時だけ出す（キーで選んでいる時は、上の行が隠れて邪魔になる）。
 * 指で使う端末では、画面の下の書式バー（FormatBar）がある
 */
const show = StateEffect.define<boolean>();

type Button = { label: string; title: string; oneLine?: boolean; run: (view: EditorView) => void };
const mark = (label: string, m: Mark, key?: string): Button => ({ label, title: key ? `${label}（${key}）` : label, run: (v) => void toggleMark(v, m) });
const BUTTONS: Button[] = [
  mark("太字", "**", combo("B")),
  mark("取り消し線", "~~", combo("Shift+X")),
  mark("強調", "=="),
  mark("コード", "`", combo("E")),
  { label: "リンク", title: "選んだ文字をリンクにする", oneLine: true, run: linkSelection },
  {
    label: "新しいページに",
    title: "選んだ所を新しいページに切り出し、ここにはリンクを残す",
    run: (v) => {
      const { from, to } = v.state.selection.main;
      envOf(v.state).takeOut(from, to);
    },
  },
];

function tip(state: EditorState): Tooltip | null {
  const { main, ranges } = state.selection;
  if (main.empty || ranges.length > 1 || state.readOnly || !state.sliceDoc(main.from, main.to).trim()) return null;
  if (inCodeBlock(state, main.from) || main.from < (okfRange(state.doc)?.body ?? 0)) return null;
  const oneLine = state.doc.lineAt(main.from).to >= main.to;
  return {
    pos: main.from,
    above: true,
    strictSide: false,
    create(view) {
      const dom = document.createElement("div");
      dom.className = "cm-selection-bar";
      dom.setAttribute("role", "toolbar");
      dom.setAttribute("aria-label", "選んだ文字の書式");
      for (const b of BUTTONS) {
        if (b.oneLine && !oneLine) continue;
        const el = document.createElement("button");
        el.type = "button";
        el.textContent = b.label;
        el.title = b.title;
        el.onmousedown = (e) => e.preventDefault(); // 本文の選択を保つ
        el.onclick = () => {
          b.run(view);
          // 続けて別の書式も付けられるように
          if (view.dom.isConnected && !view.state.selection.main.empty) view.dispatch({ effects: show.of(true) });
        };
        dom.append(el);
      }
      return { dom, offset: { x: 0, y: 6 } };
    },
  };
}

const field = StateField.define<Tooltip | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(show)) return e.value ? tip(tr.state) : null;
    return tr.docChanged || tr.selection ? null : v;
  },
  provide: (f) => showTooltip.from(f),
});

const hide = (view: EditorView) => {
  if (!view.state.field(field, false)) return false;
  view.dispatch({ effects: show.of(false) });
  return true;
};

export const selectionBar = matchMedia("(pointer: coarse)").matches
  ? []
  : [
      field,
      // 上に固定で出ている帯に隠れない側へ出す
      tooltips({ tooltipSpace: () => ({ top: 56, left: 8, bottom: innerHeight, right: innerWidth - 8 }) }),
      keymap.of([{ key: "Escape", run: hide }]),
      EditorView.domEventHandlers({
        mousedown(e, view) {
          if (e.button !== 0) return false;
          // 選び終わるのを待つ。本文の外で離すこともある
          addEventListener("mouseup", () => setTimeout(() => view.dom.isConnected && view.hasFocus && !view.state.selection.main.empty && view.dispatch({ effects: show.of(true) })), { once: true });
          return false;
        },
        blur: (_e, view) => void setTimeout(() => !view.hasFocus && hide(view)),
      }),
    ];
