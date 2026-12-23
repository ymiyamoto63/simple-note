import { WidgetType, type EditorView } from "@codemirror/view";
import { burst, strike } from "../lib/feel";
import { listDone } from "../lib/tasks";
import { editorEnv } from "./env";

/** 相対パスの添付（attachments/…）は env.fileUrl で表示用 URL に解決する */
export const isAttachment = (url: string) => /^(\.\/)?attachments\//.test(url);

export class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly pos: number) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked && o.pos === this.pos;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("span");
    box.className = "cm-task" + (this.checked ? " is-checked" : "");
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", String(this.checked));
    box.onmousedown = (e) => {
      e.preventDefault();
      // 本文の [ ] / [x] を書き換えるだけ
      const at = this.pos + 1;
      const rect = box.getBoundingClientRect();
      view.dispatch({ changes: { from: at, to: at + 1, insert: this.checked ? " " : "x" } });
      if (this.checked) return;
      // 押した時だけの手応え。描き直した後の行に付ける
      const { node } = view.domAtPos(at);
      const line = (node instanceof Element ? node : node.parentElement)?.closest(".cm-line");
      line?.querySelectorAll(".cm-task-done").forEach(strike);
      if (listDone(view.state.doc.toString(), view.state.doc.lineAt(at).number - 1)) burst(rect);
    };
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

export class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-bullet";
    s.textContent = "•";
    return s;
  }
}

export class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-hr-line";
    return s;
  }
}

export class ImageWidget extends WidgetType {
  constructor(readonly url: string, readonly alt: string, readonly pos: number) {
    super();
  }
  eq(o: ImageWidget) {
    return o.url === this.url && o.alt === this.alt;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-image";
    const img = document.createElement("img");
    if (isAttachment(this.url)) {
      wrap.classList.add("is-loading");
      void view.state
        .facet(editorEnv)
        .fileUrl(this.url.replace(/^\.\//, ""))
        .then((u) => {
          img.src = u;
          wrap.classList.remove("is-loading");
        })
        .catch(() => wrap.classList.add("is-missing"));
    } else img.src = this.url;
    img.alt = this.alt;
    img.loading = "lazy";
    img.decoding = "async";
    if (this.url.startsWith("blob:")) wrap.classList.add("is-uploading");
    img.onload = () => view.requestMeasure();
    wrap.appendChild(img);
    wrap.onmousedown = (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.pos } });
      view.focus();
    };
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}
