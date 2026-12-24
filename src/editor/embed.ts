import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { type EditorView, WidgetType } from "@codemirror/view";
import { headingsOf } from "../note/headings";
import { fuzzyScore, searchFold } from "../note/normalize";
import { type Embed, embedText } from "../note/section";
import { onThemeChange } from "../kit/theme";
import { editorEnv } from "./env";
import { embedBox } from "./readView";

/** ほかのページの一部の差し込み。本文にはリンクの1行だけを書き、中身は元のページから毎回描く */
const stops = new WeakMap<HTMLElement, () => void>();

export class EmbedWidget extends WidgetType {
  constructor(readonly embed: Embed) {
    super();
  }
  eq(o: EmbedWidget) {
    return o.embed.id === this.embed.id && o.embed.heading === this.embed.heading && o.embed.label === this.embed.label;
  }
  toDOM(view: EditorView) {
    const env = view.state.facet(editorEnv);
    const wrap = document.createElement("div");
    wrap.className = "cm-embed";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "cm-image-edit";
    edit.textContent = "編集";
    edit.title = "差し込みの行を編集";
    edit.onclick = () => {
      view.dispatch({ selection: { anchor: view.posAtDOM(wrap) }, userEvent: "select.pointer" });
      view.focus();
    };
    const measure = () => view.requestMeasure();
    const draw = () => {
      wrap.replaceChildren(embedBox(this.embed, env, measure), edit);
      measure();
    };
    draw();
    const unwatch = env.watchPage(this.embed.id, draw);
    const untheme = onThemeChange(draw);
    stops.set(wrap, () => {
      unwatch();
      untheme();
    });
    return wrap;
  }
  destroy(dom: HTMLElement) {
    stops.get(dom)?.();
  }
  ignoreEvent() {
    return true;
  }
}

/** 「差し込み：」の後ろで、ページと見出しの候補を出す。空白の後ろは見出しの絞り込み */
export function embedSource(ctx: CompletionContext): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const m = /^差し込み[：:]([^[\]]*)$/.exec(line.text.slice(0, ctx.pos - line.from));
  if (!m) return null;
  const env = ctx.state.facet(editorEnv);
  const [first = "", ...rest] = searchFold(m[1]).trim().split(/[\s›]+/);
  const want = rest.join(" ");
  const pages = [];
  for (const p of env.pages()) {
    if (p.id === env.pageId) continue;
    const s = fuzzyScore(first, searchFold(p.title || "無題"));
    if (s > 0) pages.push({ p, s });
  }
  pages.sort((a, b) => b.s - a.s || b.p.updatedAt - a.p.updatedAt);
  const options: Completion[] = [];
  // 見出しは、上位のページの分だけ読む（ページが多くても打鍵を待たせない）
  for (const { p } of pages.slice(0, 12)) {
    const title = p.title || "無題";
    const add = (heading: string) =>
      options.push({
        label: heading ? `${title} › ${heading}` : title,
        detail: heading ? "" : (p.folder ?? "ページ全体"),
        boost: -options.length,
        apply: (view, _c, _from, to) => {
          const at = view.state.doc.lineAt(to);
          const insert = `${embedText(p.id, title, heading)}\n`;
          view.dispatch({ changes: { from: at.from, to: at.to, insert }, selection: { anchor: at.from + insert.length }, userEvent: "input.complete" });
        },
      });
    if (!want) add("");
    for (const h of headingsOf(p.body)) if (!want || searchFold(h.text).includes(want)) add(h.text);
    if (options.length > 80) break;
  }
  return options.length ? { from: line.from, filter: false, options } : null;
}
