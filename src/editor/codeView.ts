import { searchPanelOpen } from "@codemirror/search";
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type EditorView, WidgetType } from "@codemirror/view";
import { highlightTree } from "@lezer/highlight";
import { CodeTools } from "./codeCopy";
import { noWrap } from "./codeWrap";
import { highlight } from "./highlight";
import { markClass, marksIn } from "./marks";
import { setToggle, toggleOpen } from "./toggles";

/**
 * コードブロックの見せ方。長い物は初めの方だけを見せ、折り返さない時は横に送れる1つの箱に描く。
 * どちらもカーソルが中に入れば、いつもの行に戻る。本文は変えない
 */
const LONG = 30;
const SHOW = 20;
/** 折り返しのボタンを出す行の長さ（全角は2と数える） */
const WIDE = 40;
const CODE_KEY = "\ncode:";

/** 印刷の間は、長いコードも全部を、折り返して出す */
export const printCode = StateEffect.define<boolean>();
const printing = StateField.define<boolean>({
  create: () => false,
  update: (v, tr) => tr.effects.reduce((on, e) => (e.is(printCode) ? e.value : on), v),
});
export const codeView = [noWrap, printing];
/** 見せ方が変わって、描き直しが要るか */
export const codeViewChanged = (a: EditorState, b: EditorState) => a.field(noWrap) !== b.field(noWrap) || a.field(printing) !== b.field(printing) || (b.field(noWrap) && searchPanelOpen(a) !== searchPanelOpen(b));

type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"];
type Code = { key: string; /** ``` の行を除いた、中身の行（1 始まり） */ first: number; last: number; from: number; to: number; closed: boolean };

const isWide = (s: string) => s.length > WIDE || (s.length > WIDE / 2 && [...s].reduce((n, c) => n + (c > "\u2e80" ? 2 : 1), 0) > WIDE);
export function hasWideLine(doc: Text, first: number, last: number) {
  for (let n = first; n <= last; n++) if (isWide(doc.line(n).text)) return true;
  return false;
}

function readCode(doc: Text, node: SyntaxNode, seen: Map<string, number>): Code {
  const [from, to] = [doc.lineAt(node.from), doc.lineAt(node.to)];
  const closed = node.getChildren("CodeMark").length > 1;
  const [first, last] = [from.number + 1, closed ? to.number - 1 : to.number];
  const name = first <= last ? doc.line(first).text.trim().slice(0, 80) : "";
  const nth = seen.get(name) ?? 0;
  seen.set(name, nth + 1);
  return { key: `${CODE_KEY}${name}#${nth}`, first, last, from: from.from, to: to.to, closed };
}

const moreText = (left: number) => `続きを表示（残り${left}行）`;
const LESS = "短くする";

function foldButton(view: EditorView, key: string, open: boolean, text: string) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "cm-code-more";
  b.textContent = text;
  b.setAttribute("aria-expanded", String(!open));
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = () => view.dispatch({ effects: setToggle.of({ key, open }) });
  return b;
}

class MoreWidget extends WidgetType {
  constructor(readonly key: string, readonly open: boolean, readonly text: string, readonly marks = "") {
    super();
  }
  eq(o: MoreWidget) {
    return o.key === this.key && o.open === this.open && o.text === this.text && o.marks === this.marks;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-code-rest" + markClass(this.marks);
    el.append(foldButton(view, this.key, this.open, this.text));
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** 折り返さないコード。中を押すと、そこから書ける */
class WideCode extends WidgetType {
  constructor(readonly code: string, readonly key: string, readonly rest: number, readonly foldable: boolean, readonly parsed: boolean, readonly marks: string, /** 本文での位置。色を付ける時だけに使う */ readonly at: number) {
    super();
  }
  eq(o: WideCode) {
    return o.code === this.code && o.key === this.key && o.rest === this.rest && o.foldable === this.foldable && o.parsed === this.parsed && o.marks === this.marks;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-code-wide" + markClass(this.marks);
    const pre = document.createElement("pre");
    pre.tabIndex = 0;
    el.append(new CodeTools(true, true).toDOM(view), pre);
    /** 中身の先頭の位置 */
    const start = () => {
      const { doc } = view.state;
      const line = doc.lineAt(view.posAtDOM(el)).number;
      return line < doc.lines ? doc.line(line + 1).from : null;
    };
    const { at } = this;
    let done = 0;
    // 位置がずれていたら、色を付けずに出す
    if (view.state.sliceDoc(at, at + this.code.length) === this.code)
      highlightTree(syntaxTree(view.state), highlight, (from, to, cls) => {
        if (from - at > done) pre.append(this.code.slice(done, from - at));
        const span = document.createElement("span");
        span.className = cls;
        span.textContent = this.code.slice(Math.max(done, from - at), to - at);
        pre.append(span);
        done = to - at;
      }, at, at + this.code.length);
    pre.append(this.code.slice(done));
    pre.onclick = (e) => {
      const sel = getSelection();
      if (sel && !sel.isCollapsed) return; // 文字を選んでいる
      const base = start();
      if (base === null || !view.state.sliceDoc(base).startsWith(this.code)) return;
      const spot = document.caretPositionFromPoint?.(e.clientX, e.clientY);
      const range = document.createRange();
      range.selectNodeContents(pre);
      if (spot && pre.contains(spot.offsetNode)) range.setEnd(spot.offsetNode, spot.offset);
      view.dispatch({ selection: { anchor: base + range.toString().length }, userEvent: "select.pointer" });
      view.focus();
    };
    if (this.rest) el.append(foldButton(view, this.key, true, moreText(this.rest)));
    else if (this.foldable) el.append(foldButton(view, this.key, false, LESS));
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** blocks.ts に渡す飾り（mermaid の図のほか） */
export function codeDeco(state: EditorState, node: SyntaxNode, seen: Map<string, number>, inside: (from: number, to: number) => boolean): Range<Decoration>[] {
  const { doc } = state;
  const c = readCode(doc, node, seen);
  const count = c.last - c.first + 1;
  if (count < 1 || state.field(printing)) return [];
  const long = count > LONG;
  const open = !long || state.field(toggleOpen)[c.key] === true;
  const rest = open ? 0 : count - SHOW;
  // 箇条書きの中のコードは、字下げを除いて描けないので、いつもの行のまま
  if (state.field(noWrap) && node.from === c.from && c.closed && !searchPanelOpen(state) && !inside(c.from, c.to) && hasWideLine(doc, c.first, c.last)) {
    const code = doc.sliceString(doc.line(c.first).from, doc.line(c.last - rest).to);
    const parsed = syntaxTree(state).resolveInner(doc.line(c.first).from, 1).name !== "CodeText";
    return [Decoration.replace({ widget: new WideCode(code, c.key, rest, long, parsed, marksIn(state, c.from, c.to), doc.line(c.first).from), block: true }).range(c.from, c.to)];
  }
  if (!long) return [];
  if (open) return c.closed ? [Decoration.widget({ widget: new MoreWidget(c.key, false, LESS), block: true, side: 1 }).range(doc.line(c.last).to)] : [];
  const [from, to] = [doc.line(c.first + SHOW).from, doc.line(c.last).to];
  // 続きを書いている間は、隠さない
  if (inside(from, to)) return [];
  return [Decoration.replace({ widget: new MoreWidget(c.key, true, moreText(rest), marksIn(state, from, to)), block: true }).range(from, to)];
}

/** pos が、隠れているコードの続きの中なら、見せる指示 */
export function revealCode(state: EditorState, pos: number): StateEffect<unknown>[] {
  const out: StateEffect<unknown>[] = [];
  const seen = new Map<string, number>();
  syntaxTree(state).iterate({
    enter: (n) => {
      if (n.from > pos) return false;
      if (n.name !== "FencedCode") return;
      const c = readCode(state.doc, n.node, seen);
      if (c.last - c.first >= LONG && pos >= state.doc.line(c.first + SHOW).from && pos <= c.to) out.push(setToggle.of({ key: c.key, open: true }));
      return false;
    },
  });
  return out;
}
