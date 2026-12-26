import { describe, expect, it } from "vitest";
import { blockAt, blocksOf, moveBlock, spotsFor } from "../src/note/moveBlock";

/** line の物を、before 行目の前（省けば一番下）へ動かした本文 */
function move(body: string, line: number, before: number, indent?: number) {
  const lines = body.split("\n");
  const blocks = blocksOf(lines);
  const b = blockAt(blocks, line);
  if (!b) throw new Error("動かす物が無い");
  const r = moveBlock(lines, blocks, b, before, indent);
  if (!r) return null;
  // 小さな書き換えの組が、できあがりと合うこと（番号の振り直しを除く）
  const made: string[] = [];
  let at = 0;
  for (const e of r.edits) {
    made.push(...lines.slice(at, e.from), ...e.lines);
    at = e.to;
  }
  made.push(...lines.slice(at));
  const plain = (s: string[]) => s.map((l) => l.trimStart().replace(/^\d+/, "0"));
  expect(plain(made)).toEqual(plain(r.next));
  expect(r.next[r.at]?.trim()).toContain((lines[b.from] ?? "").trim().replace(/^\d+[.)]\s*/, ""));
  return r.next.join("\n");
}
const spots = (body: string, line: number) => {
  const blocks = blocksOf(body.split("\n"));
  const b = blockAt(blocks, line);
  return b ? spotsFor(blocks, b).map((s) => s.before) : [];
};

describe("行や段落をつまんで動かす", () => {
  it("段落は、間の空行を保って動く", () => {
    expect(move("A\n\nB\n\nC", 0, 5)).toBe("B\n\nC\n\nA");
    expect(move("A\n\nB\n\nC", 4, 0)).toBe("C\n\nA\n\nB");
    expect(move("A\n\nB\n\nC", 0, 4)).toBe("B\n\nA\n\nC");
    expect(move("A\n\nB\n", 0, 3)).toBe("B\n\nA\n");
  });
  it("詰めて書いた行は、詰めたまま動く", () => {
    expect(move("A\nB\nC", 0, 3)).toBe("B\nC\nA");
    expect(move("A\nB\nC", 2, 0)).toBe("C\nA\nB");
    expect(move("A\nB\nC", 2, 1)).toBe("A\nC\nB");
  });
  it("元の所なら動かない", () => {
    expect(move("A\n\nB", 0, 0)).toBeNull();
    expect(move("A\n\nB", 0, 2)).toBeNull();
  });
  it("箇条書きは下の項目ごと動き、番号を数え直す", () => {
    expect(move("- a\n  - b\n- c", 0, 3)).toBe("- c\n- a\n  - b");
    expect(move("1. a\n2. b\n3. c", 2, 0)).toBe("1. c\n2. a\n3. b");
    expect(move("1. a\n2. b\n3. c\n\n文\n\n1. x\n2. y", 0, 7)).toBe("1. b\n2. c\n\n文\n\n1. x\n2. a\n3. y");
  });
  it("深さを選んで置ける", () => {
    const body = "- a\n  - b\n- c\n- d";
    const blocks = blocksOf(body.split("\n"));
    const d = blockAt(blocks, 3);
    expect(d && spotsFor(blocks, d).find((s) => s.before === 2)?.indents.map((i) => i.indent)).toEqual([0, 2]);
    expect(move(body, 3, 2, 2)).toBe("- a\n  - b\n  - d\n- c");
    expect(move(body, 1, 2, 0)).toBe("- a\n- b\n- c\n- d");
  });
  it("箇条書きを段落の間へ、段落を箇条書きの間へ", () => {
    expect(move("- a\n- b\n\n文1\n\n文2", 0, 5)).toBe("- b\n\n文1\n\n- a\n\n文2");
    expect(move("- a\n- b\n\n文", 3, 1)).toBe("- a\n\n文\n\n- b");
    // 前の箇条書きの続きになる
    expect(move("- a\n\n文\n\n- b", 4, 2)).toBe("- a\n- b\n\n文");
  });
  it("表・コード・引用・トグルは丸ごと動き、文がくっつかない", () => {
    const table = "| a |\n| --- |\n| 1 |";
    expect(move(`${table}\n\nA\nB`, 2, 5)).toBe(`A\n\n${table}\n\nB`);
    expect(move("```\n- x\n\ny\n```\n\nA", 1, 7)).toBe("A\n\n```\n- x\n\ny\n```");
    expect(move("> [!NOTE]\n> x\nA\nB", 0, 4)).toBe("A\nB\n\n> [!NOTE]\n> x");
    expect(spots(`A\n\n${table}\n\nB`, 0)).toEqual([2, 6, 7]);
  });
  it("トグルの中へ入れられて、中から出せる", () => {
    const t = "<details>\n<summary>t</summary>\n\nA\n\n</details>";
    expect(move(`B\n\n${t}`, 0, 5)).toBe("<details>\n<summary>t</summary>\n\nB\n\nA\n\n</details>");
    expect(move(`${t}\n\nB`, 3, 7)).toBe("<details>\n<summary>t</summary>\n\n</details>\n\nA\n\nB");
    expect(spots(`${t}\n\nB`, 0)).toEqual([7, 8]);
  });
  it("作成日時の行より上には置けない", () => {
    expect(spots("2026-12-26 10:00\n\nA\n\nB", 4)).toEqual([2, 5]);
    expect(move("2026-12-26 10:00\n\nA\n\nB", 4, 2)).toBe("2026-12-26 10:00\n\nB\n\nA");
  });
  it("段落は、入れ子の項目の間には割り込まない", () => {
    expect(spots("- a\n  - b\n- c\n\n文", 4)).toEqual([0, 2, 5]);
  });
});
