// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { toggleMark } from "../src/editor/format";

/** [ と ] で選択範囲、| でカーソルを表す */
function run(src: string, mark: "**" | "*" = "**") {
  const cur = src.indexOf("|");
  const a = cur >= 0 ? cur : src.indexOf("[");
  const b = cur >= 0 ? cur : src.indexOf("]") - 1;
  const view = new EditorView({ state: EditorState.create({ doc: src.replace(/[[\]|]/g, ""), selection: { anchor: a, head: b } }) });
  toggleMark(view, mark);
  const { from, to } = view.state.selection.main;
  const d = view.state.doc.toString();
  view.destroy();
  return from === to ? `${d.slice(0, from)}|${d.slice(from)}` : `${d.slice(0, from)}[${d.slice(from, to)}]${d.slice(to)}`;
}

describe("太字・斜体の切り替え", () => {
  it("選んだ所を囲み、もう一度で外す", () => {
    expect(run("これは[重要]です")).toBe("これは**[重要]**です");
    expect(run("これは**[重要]**です")).toBe("これは[重要]です");
    expect(run("これは[**重要**]です")).toBe("これは[重要]です");
  });
  it("前後の空白は外に出す", () => expect(run("a[ b ]c")).toBe("a **[b]** c"));
  it("太字と斜体を取り違えない", () => {
    expect(run("**[重要]**", "*")).toBe("***[重要]***");
    expect(run("***[重要]***", "*")).toBe("**[重要]**");
    expect(run("*[重要]*")).toBe("***[重要]***");
  });
  it("選んでいなければ間にカーソルを置き、終わりで押すと外へ出る", () => {
    expect(run("a|")).toBe("a**|**");
    expect(run("a**|**")).toBe("a|");
    expect(run("**語|**")).toBe("**語**|");
  });
  it("複数の行は行ごとに囲み、行頭の記号は外に残す", () => expect(run("[- [ ] 一\n\n## 二]".replace("[ ]", "( )")).replace("( )", "[ ]")).toContain("## **二**"));
});
