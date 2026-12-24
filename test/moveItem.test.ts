import { describe, expect, it } from "vitest";
import { moveItem } from "../src/note/moveItem";

/** text の中の > で始まる行を動かす */
function run(text: string, dir: -1 | 1) {
  const marked = text.split("\n");
  const first = marked.findIndex((l) => l.startsWith(">"));
  const last = first + marked.filter((l) => l.startsWith(">")).length - 1;
  const lines = marked.map((l) => l.replace(/^>/, ""));
  const m = moveItem((i) => lines[i], lines.length, first, last, dir);
  if (!m || m === "stay") return m;
  const out = [...lines.slice(0, m.from), ...m.next, ...lines.slice(m.to + 1)];
  expect(out[m.moved].replace(/\d+/, "")).toBe(lines[first].replace(/\d+/, ""));
  expect([...out].map((l) => l.replace(/\d+/, "")).sort()).toEqual(lines.map((l) => l.replace(/\d+/, "")).sort());
  return out.join("\n");
}

describe("箇条書きを下の項目ごと動かす", () => {
  const list = "- 登録\n  - 項目は10個\n  - エラーは次回\n>- リリース日\n  - 1月\n- 他";
  it("となりの項目と、子ごと入れ替わる", () => {
    expect(run(list, -1)).toBe("- リリース日\n  - 1月\n- 登録\n  - 項目は10個\n  - エラーは次回\n- 他");
    expect(run(list, 1)).toBe("- 登録\n  - 項目は10個\n  - エラーは次回\n- 他\n- リリース日\n  - 1月");
  });
  it("空行を挟む項目・選んだ複数の項目", () => {
    expect(run("- a\n\n>- b\n\n  続き\n\n- c", -1)).toBe("- b\n\n  続き\n\n- a\n\n- c");
    expect(run("- a\n>- b\n>- c\n  - c1\n- d", 1)).toBe("- a\n- d\n- b\n- c\n  - c1");
  });
  it("端の子は、となりの親の下へ移る。移る先が無ければ動かない", () => {
    const two = (a: string, b: string) => `- A\n  - a1\n${a}- B\n${b}  - b2`;
    expect(run(two("", ">  - b1\n"), -1)).toBe(two("  - b1\n", ""));
    expect(run(two(">  - a2\n", "  - b1\n"), 1)).toBe(two("", "  - a2\n  - b1\n"));
    expect(run("- A\n>  - a1", -1)).toBe("stay");
    expect(run("- A\n>  - a1\n\n文章", 1)).toBe("stay");
    expect(run(">- A\n- B", -1)).toBe("stay");
  });
  it("リストの端では、外の行と1行ずつ入れ替わる", () => {
    expect(run("# 見出し\n>- A\n  - a1", -1)).toBe("- A\n  - a1\n# 見出し");
    expect(run(">- A\n  - a1\n文章\n続き", 1)).toBe("文章\n- A\n  - a1\n続き");
  });
  it("番号は場所に残す", () => {
    expect(run("1. a\n>2. b\n   - b1\n3. c", -1)).toBe("1. b\n   - b1\n2. a\n3. c");
    expect(run(">9. a\n10. b", 1)).toBe("10. b\n9. a");
  });
  it("箇条書きでない行・混ざった選択は、標準の動きに任せる", () => {
    expect(run("a\n>b", -1)).toBeNull();
    expect(run(">- a\n>文章", 1)).toBeNull();
    expect(run("- a\n>  - a1\n>- b", 1)).toBeNull();
  });
});
