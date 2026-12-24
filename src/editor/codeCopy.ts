import { syntaxTree } from "@codemirror/language";
import { type EditorView, WidgetType } from "@codemirror/view";
import { copyText } from "../kit/clipboard";
import { toast } from "../kit/toast";

/** コードブロックの右上の「コピー」。``` と言語の名前を除いた中身だけを入れる */
export class CodeCopyWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view: EditorView) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cm-code-copy";
    b.textContent = "コピー";
    b.setAttribute("aria-label", "コードをコピー");
    b.onmousedown = (e) => e.preventDefault(); // カーソルを動かさない
    let timer = 0;
    b.onclick = async () => {
      const text = codeAt(view, view.posAtDOM(b));
      if (text === null || !(await copyText(text))) return toast("コピーできませんでした");
      b.textContent = "コピーしました";
      clearTimeout(timer);
      timer = window.setTimeout(() => (b.textContent = "コピー"), 1500);
    };
    return b;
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
