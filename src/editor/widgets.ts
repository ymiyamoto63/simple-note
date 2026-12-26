import { syntaxTree } from "@codemirror/language";
import { imageName, imageWidth, withWidth } from "../note/imageSize";
import { WidgetType, type EditorView } from "@codemirror/view";
import { cheer, strike } from "../kit/feel";
import { isRun, listDone } from "../../shared/tasks";
import { stampLine } from "../features/runs/domain/runs";
import { openListMenu } from "./doneList";
import { envOf } from "./env";

/** pos にある [ ] / [x] を書き換える */
export function flipTask(view: EditorView, pos: number, checked: boolean) {
  const at = pos + 1;
  const mark = { from: at, to: at + 1, insert: checked ? " " : "x" };
  const { doc } = view.state;
  if (isRun(doc.sliceString(0, 2000))) {
    // 作業記録では、付けた人と時刻を行の終わりに残す（外せば消す）
    const line = doc.lineAt(at);
    const next = line.text.slice(0, at - line.from) + mark.insert + line.text.slice(at + 1 - line.from);
    view.dispatch({ changes: { from: line.from, to: line.to, insert: stampLine(next, envOf(view.state).me()) } });
  } else view.dispatch({ changes: mark });
}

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
      const at = this.pos + 1;
      const rect = box.getBoundingClientRect();
      flipTask(view, this.pos, this.checked);
      if (this.checked) return;
      // 押した時だけの手応え。描き直した後の行に付ける
      const { node } = view.domAtPos(at);
      const line = (node instanceof Element ? node : node.parentElement)?.closest(".cm-line");
      line?.querySelectorAll(".cm-task-done").forEach(strike);
      if (listDone(view.state.doc.toString(), view.state.doc.lineAt(at).number - 1)) cheer(rect);
    };
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

/** チェックリストの進み具合。最初のチェックの行の右に、小さな輪と「4/5」を出す（表示だけ） */
export class ProgressWidget extends WidgetType {
  constructor(readonly done: number, readonly total: number) {
    super();
  }
  eq(o: ProgressWidget) {
    return o.done === this.done && o.total === this.total;
  }
  toDOM(view: EditorView) {
    const s = document.createElement("span");
    s.setAttribute("role", "button");
    s.tabIndex = 0;
    const open = (e: Event) => {
      e.preventDefault();
      openListMenu(view, s);
    };
    s.onmousedown = (e) => e.preventDefault(); // カーソルを動かさない
    s.onclick = open;
    s.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && open(e);
    s.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="6" pathLength="100"/></svg><span></span>';
    this.updateDOM(s);
    return s;
  }
  /** 作り直さず数だけ変えると、輪が前の位置から伸びる */
  updateDOM(s: HTMLElement) {
    s.className = "cm-progress" + (this.done === this.total ? " is-full" : "");
    s.title = `${this.total}件のうち${this.done}件が完了${this.done ? "。押すと、済んだ項目を隠すか、まとめて外せます" : ""}`;
    s.style.setProperty("--left", String(100 - (this.done / this.total) * 100));
    s.lastElementChild?.replaceChildren(`${this.done}/${this.total}`);
    return true;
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

/** 項目の続きの行の頭。記号と同じ幅を空ける（番号の時は、その番号の幅） */
export class HangWidget extends WidgetType {
  constructor(readonly number: string) {
    super();
  }
  eq(o: HangWidget) {
    return o.number === this.number;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = this.number ? "cm-hang-number" : "cm-hang";
    s.textContent = this.number;
    return s;
  }
}

/** 注意書きの種類の名前 */
export class CalloutWidget extends WidgetType {
  constructor(readonly label: string) {
    super();
  }
  eq(o: CalloutWidget) {
    return o.label === this.label;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-callout-label";
    s.textContent = this.label;
    return s;
  }
  ignoreEvent() {
    return false;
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

const SIZES: [string, number | null][] = [
  ["小", 240],
  ["中", 480],
  ["大", null],
];

/** 本文の ![名前|幅](URL) の幅だけを書き換える */
function resizeImage(view: EditorView, wrap: HTMLElement, width: number | null) {
  const pos = view.posAtDOM(wrap);
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name !== "Image") continue;
    const [open, close] = n.getChildren("LinkMark");
    if (!open || !close) return;
    const alt = view.state.sliceDoc(open.to, close.from);
    const insert = withWidth(alt, width);
    if (insert !== alt) view.dispatch({ changes: { from: open.to, to: close.from, insert }, userEvent: "input" });
    return;
  }
}

export class ImageWidget extends WidgetType {
  constructor(readonly url: string, readonly alt: string, readonly pos: number, /** 画像に付いているリンク */ readonly href = "") {
    super();
  }
  eq(o: ImageWidget) {
    return o.url === this.url && o.alt === this.alt && o.href === this.href;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-image";
    const img = document.createElement("img");
    // ほかのサイトの画像には、このアプリの名前を伝えない（元のサイトの外からだと断るサイトでも出やすい）。src より先に決める
    img.referrerPolicy = "no-referrer";
    img.src = this.url;
    img.alt = imageName(this.alt);
    const width = imageWidth(this.alt);
    if (width) {
      img.style.width = `${width}px`;
      img.style.maxHeight = "none"; // 高さで止めると縦横の比が崩れる
    }
    img.loading = "lazy";
    img.decoding = "async";
    if (this.url.startsWith("blob:")) wrap.classList.add("is-uploading");
    img.onload = () => view.requestMeasure();
    // クリックは拡大。Markdown の編集は右上のボタンから（位置は前の行の編集でずれるので、押した時に調べる）
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "cm-image-edit";
    edit.textContent = "編集";
    edit.title = "画像の Markdown を編集";
    const tools = document.createElement("span");
    tools.className = "cm-image-tools";
    for (const [label, size] of SIZES) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.title = size ? `幅を${size}pxにする` : "元の大きさ（本文の幅まで）にする";
      b.setAttribute("aria-pressed", String(width === size));
      b.onclick = () => resizeImage(view, wrap, size);
      tools.append(b);
    }
    if (/^https?:/i.test(this.href)) {
      const open = document.createElement("button");
      open.type = "button";
      open.textContent = "リンク";
      open.title = `リンク先を開く: ${this.href}`;
      open.onclick = () => window.open(this.href, "_blank", "noopener");
      tools.append(open);
    }
    tools.append(edit);
    const grip = document.createElement("span");
    grip.className = "cm-image-grip";
    grip.title = "ドラッグで大きさを変える";
    grip.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      const start = img.getBoundingClientRect().width;
      const most = (wrap.parentElement ?? view.contentDOM).getBoundingClientRect().width;
      let next = start;
      img.style.maxHeight = "none";
      grip.onpointermove = (m) => {
        next = Math.round(Math.max(60, Math.min(most, start + m.clientX - e.clientX)));
        img.style.width = `${next}px`;
      };
      grip.onpointerup = grip.onpointercancel = () => {
        grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
        if (next !== start) resizeImage(view, wrap, next);
        view.requestMeasure();
      };
    };
    wrap.append(img, tools, grip);
    wrap.onmousedown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
    };
    wrap.onclick = (e) => {
      if (e.target === edit) {
        view.dispatch({ selection: { anchor: view.posAtDOM(wrap) } });
        view.focus();
      } else if (e.target === img && img.naturalWidth) envOf(view.state).openImage(img.src, imageName(this.alt), this.url);
    };
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}
