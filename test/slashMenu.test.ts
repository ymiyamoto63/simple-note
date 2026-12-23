// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { EditorState, EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ITEMS, runItem, setLinePrefix } from "../src/editor/complete";

const view = (doc: string, anchor: number, head = anchor) => new EditorView({ state: EditorState.create({ doc, selection: EditorSelection.single(anchor, head) }) });
const item = (label: string) => ITEMS.find((it) => it.label === label)!;

describe("/ メニューのショートカット", () => {
  it("全項目に別々のキーがある", () => {
    const codes = ITEMS.map((it) => it.code);
    expect(new Set(codes).size).toBe(ITEMS.length);
    // Mac の ⌘⌥ で OS・Chrome に奪われるキーは使わない
    for (const k of ["KeyD", "KeyM", "KeyH", "KeyI", "KeyJ", "KeyC", "KeyU", "KeyL", "KeyB"]) expect(codes).not.toContain(k);
  });

  it("見出しは行頭に付け、同じキーでもう一度押すと外す。別の見出しには付け替える", () => {
    const v = view("会議メモ", 2);
    setLinePrefix(v, "# ");
    expect(v.state.doc.toString()).toBe("# 会議メモ");
    setLinePrefix(v, "## ");
    expect(v.state.doc.toString()).toBe("## 会議メモ");
    setLinePrefix(v, "## ");
    expect(v.state.doc.toString()).toBe("会議メモ");
  });

  it("複数行の番号リストは連番にし、空行は飛ばす。字下げは保つ", () => {
    const doc = "- 一\n\n  - 二\n三";
    const v = view(doc, 0, doc.length);
    setLinePrefix(v, "1. ");
    expect(v.state.doc.toString()).toBe("1. 一\n\n  2. 二\n3. 三");
  });

  it("チェック済みの行もチェックリストとみなして外す", () => {
    const v = view("- [x] 済み", 0);
    setLinePrefix(v, "- [ ] ");
    expect(v.state.doc.toString()).toBe("済み");
  });

  it("表は空行ならその場に、文字のある行なら次の行に入れる", () => {
    const v = view("本文", 1);
    runItem(item("表"), v);
    expect(v.state.doc.toString()).toBe("本文\n| 項目 | 内容 |\n| --- | --- |\n| | |\n\n");
  });

  it("コードは選んだ行を包み、カーソルを言語名の位置に置く", () => {
    const v = view("a\nb\nc", 2, 3);
    runItem(item("コード"), v);
    expect(v.state.doc.toString()).toBe("a\n```\nb\n```\nc");
    expect(v.state.selection.main.head).toBe(5);
  });

  it("トグルは選んだ行を中に入れ、カーソルを見出し欄に置く", () => {
    const v = view("中身\n", 0, 2);
    runItem(item("トグル"), v);
    expect(v.state.doc.toString()).toBe("<details>\n<summary></summary>\n\n中身\n\n</details>\n\n");
    expect(v.state.selection.main.head).toBe("<details>\n<summary>".length);
  });

  it("日付はカーソル位置に入れる", () => {
    const v = view("日付: ", 4);
    runItem(item("今日の日付"), v);
    expect(v.state.doc.toString()).toMatch(/^日付: \d{4}-\d{2}-\d{2}$/);
  });
});
