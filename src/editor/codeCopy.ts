import { syntaxTree } from "@codemirror/language";
import { type EditorView, WidgetType } from "@codemirror/view";
import { copyText } from "../kit/clipboard";
import { toast } from "../kit/toast";
import { flipWrap } from "./codeWrap";

/** コードブロックの右上の「コピー」と「折り返す・折り返さない」。コピーは ``` と言語の名前を除いた中身だけを入れる */
export class CodeTools extends WidgetType {
  constructor(readonly wrap: boolean, readonly noWrap: boolean) {
    super();
  }
  eq(o: CodeTools) {
    return o.wrap === this.wrap && o.noWrap === this.noWrap;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("span");
    box.className = "cm-code-tools";
    const add = (text: string, label: string, run: (b: HTMLButtonElement) => unknown) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.setAttribute("aria-label", label);
      b.onmousedown = (e) => e.preventDefault(); // カーソルを動かさない
      b.onclick = () => void run(b);
      box.append(b);
      return b;
    };
    if (this.wrap) add(this.noWrap ? "折り返す" : "折り返さない", this.noWrap ? "長い行を折り返す" : "長い行を折り返さず、横に送って見る", () => flipWrap(view));
    let timer = 0;
    add("コピー", "コードをコピー", async (b) => {
      const text = codeAt(view, view.posAtDOM(box));
      if (text === null || !(await copyText(text))) return toast("コピーできませんでした");
      b.textContent = "コピーしました";
      clearTimeout(timer);
      timer = window.setTimeout(() => (b.textContent = "コピー"), 1500);
    }).classList.add("cm-code-copy");
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

function codeAt(view: EditorView, pos: number): string | null {
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent)
    if (n.name === "FencedCode") return n.getChildren("CodeText").map((c) => view.state.sliceDoc(c.from, c.to)).join("");
  return null;
}
