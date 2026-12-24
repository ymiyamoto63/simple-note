import { syntaxTree } from "@codemirror/language";
import { type Range, StateEffect } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { editorEnv } from "../../../editor/env";

/** 用語集にある言葉に薄い下線を引き、マウスを載せる（指ならタップする）と意味を出す。本文は変えない */

const SKIP = /^(?:InlineCode|FencedCode|CodeBlock|CodeText|URL|Link|Image|Autolink|HTMLTag|HTMLBlock)$/;
const changed = StateEffect.define<null>();
/** 用語集が変わった時に、下線を引き直す */
export const refreshTerms = (view: EditorView) => view.dispatch({ effects: changed.of(null) });

/** 用語集のページ自身と、用語を定義したページには引かない */
function patternFor(view: EditorView) {
  const env = view.state.facet(editorEnv);
  const g = env.glossary();
  return { pattern: g.pattern, own: (term: string) => g.terms.get(term)?.pageId === env.pageId };
}

function build(view: EditorView): DecorationSet {
  const { pattern, own } = patternFor(view);
  if (!pattern) return Decoration.none;
  const out: Range<Decoration>[] = [];
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    for (const m of view.state.doc.sliceString(from, to).matchAll(pattern)) {
      if (own(m[0])) continue;
      const at = from + m.index;
      let skip = false;
      for (let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(at, 1); n && !skip; n = n.parent) skip = SKIP.test(n.name);
      if (!skip) out.push(Decoration.mark({ class: "cm-term", attributes: { "data-term": m[0] } }).range(at, at + m[0].length));
    }
  }
  return Decoration.set(out, true);
}

/** 表のセルなど、本文とは別に描いた所にも下線を引く */
export function markTerms(el: HTMLElement, view: EditorView) {
  const { pattern, own } = patternFor(view);
  if (!pattern) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    if (node.parentElement?.closest("a, code")) continue;
    // 後ろから切り出せば、前の位置はずれない
    for (const m of [...node.data.matchAll(pattern)].reverse()) {
      if (own(m[0])) continue;
      const word = node.splitText(m.index);
      word.splitText(m[0].length);
      const s = document.createElement("span");
      s.className = "cm-term";
      s.dataset.term = m[0];
      word.replaceWith(s);
      s.append(word);
    }
  }
}

export const terms = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    tip: HTMLElement | null = null;
    timer = 0;
    over: Element | null = null;
    constructor(readonly view: EditorView) {
      this.decorations = build(view);
      view.dom.addEventListener("pointerover", this.enter);
      view.dom.addEventListener("click", this.tap);
      view.dom.addEventListener("pointerleave", this.hide);
      for (const e of ["scroll", "keydown", "pointerdown"]) addEventListener(e, this.hide, true);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state) || u.transactions.some((tr) => tr.effects.some((e) => e.is(changed)))) this.decorations = build(u.view);
    }
    enter = (e: PointerEvent) => {
      const el = (e.target as Element).closest<HTMLElement>(".cm-term");
      if (el === this.over || e.pointerType !== "mouse") return;
      this.hide();
      this.over = el;
      if (el) this.timer = window.setTimeout(() => this.show(el), 250);
    };
    /** 指には「載せる」が無いので、タップで出す */
    tap = (e: MouseEvent) => {
      const el = (e.target as Element).closest<HTMLElement>(".cm-term");
      if (!el || (e as PointerEvent).pointerType === "mouse") return;
      this.hide();
      this.show(el);
    };
    hide = () => {
      clearTimeout(this.timer);
      this.tip?.remove();
      this.tip = this.over = null;
    };
    show(el: HTMLElement) {
      const t = this.view.state.facet(editorEnv).glossary().terms.get(el.dataset.term ?? "");
      if (!t || !el.isConnected) return;
      const tip = (this.tip = document.createElement("div"));
      tip.className = "term-tip";
      tip.setAttribute("role", "tooltip");
      for (const [tag, text] of [["b", t.term], ["span", t.meaning], ["small", t.page]] as const) {
        const d = document.createElement(tag);
        d.textContent = text;
        tip.append(d);
      }
      document.body.append(tip);
      const r = el.getClientRects()[0] ?? el.getBoundingClientRect();
      const b = tip.getBoundingClientRect();
      const below = r.bottom + 6 + b.height <= innerHeight || r.top < b.height + 12;
      tip.style.left = `${Math.max(8, Math.min(r.left, innerWidth - b.width - 8))}px`;
      tip.style.top = `${below ? r.bottom + 6 : r.top - b.height - 6}px`;
    }
    destroy() {
      this.hide();
      this.view.dom.removeEventListener("pointerover", this.enter);
      this.view.dom.removeEventListener("click", this.tap);
      this.view.dom.removeEventListener("pointerleave", this.hide);
      for (const e of ["scroll", "keydown", "pointerdown"]) removeEventListener(e, this.hide, true);
    }
  },
  { decorations: (v) => v.decorations },
);
