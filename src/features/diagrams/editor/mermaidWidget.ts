import { type EditorView, WidgetType } from "@codemirror/view";
import { editorEnv } from "../../../editor/env";
import { markClass } from "../../../editor/marks";
import { getTheme, onThemeChange } from "../../../kit/theme";
import { drawMermaid, svgCache, svgKey } from "./mermaid";

/** 表示中の図 → 配色の切り替えを聞くのをやめる関数 */
const mermaidStop = new WeakMap<HTMLElement, () => void>();

export class MermaidWidget extends WidgetType {
  constructor(readonly code: string, readonly from: number, readonly marks = "") {
    super();
  }
  eq(o: MermaidWidget) {
    return o.code === this.code && o.marks === this.marks;
  }
  get estimatedHeight() {
    return svgCache.has(svgKey(getTheme(), this.code)) ? -1 : 120;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-mermaid" + markClass(this.marks);
    const draw = () => {
      const theme = getTheme();
      const show = (svg: string) => {
        el.classList.remove("is-loading", "is-error", "is-drawing");
        el.innerHTML = svg;
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "cm-image-edit";
        edit.textContent = "編集";
        edit.title = "図の Markdown を編集";
        el.append(edit);
      };
      const cached = svgCache.get(svgKey(theme, this.code));
      if (cached) return show(cached);
      // 配色を切り替えた時は、新しい図ができるまで前の図を出しておく
      el.classList.add("is-drawing");
      if (!el.firstElementChild) {
        el.classList.add("is-loading");
        el.textContent = "図を描画中…";
      }
      drawMermaid(theme, this.code)
        .then((svg) => {
          if (theme !== getTheme()) return; // 描いている間に切り替わった（新しい配色の分が別に描かれる）
          show(svg);
          view.requestMeasure();
        })
        .catch((err) => {
          el.classList.remove("is-loading", "is-drawing");
          el.classList.add("is-error");
          el.textContent = err instanceof Event ? "図の描画部品を読み込めませんでした（オフライン？）" : "Mermaid の記述に誤りがあります: " + String(err?.message ?? err).split("\n")[0];
          document.querySelectorAll(`[id^="dmmd-"]`).forEach((n) => n.remove());
        });
    };
    draw();
    mermaidStop.set(el, onThemeChange(draw));
    // クリックは拡大。Markdown の編集は右上のボタンから。描けなかった図は、直せるようにクリックで編集に入る
    el.onmousedown = (e) => e.button === 0 && e.preventDefault();
    el.onclick = (e) => {
      const svg = (e.target as Element).closest(".cm-image-edit") ? null : el.querySelector("svg");
      if (svg) return view.state.facet(editorEnv).openDiagram(svg.outerHTML);
      view.dispatch({ selection: { anchor: view.posAtDOM(el) + 1 }, userEvent: "select.pointer" });
      view.focus();
    };
    return el;
  }
  destroy(dom: HTMLElement) {
    mermaidStop.get(dom)?.();
  }
  ignoreEvent() {
    return true;
  }
}
