import { describe, expect, it } from "vitest";
import { editTable, parseTsv, toTsv } from "../src/features/tables/domain/table";
import type { Move } from "../src/note/moveItem";
import { moveSectionTo, swapSection } from "../src/note/moveSection";

function apply(body: string, m: Move | "stay" | null) {
  if (!m || m === "stay") return m;
  const lines = body.split("\n");
  const out = [...lines.slice(0, m.from), ...m.next, ...lines.slice(m.to + 1)];
  expect(out[m.moved]).toMatch(/^#/);
  return out.join("\n");
}

describe("見出しの節を中身ごと動かす", () => {
  const body = "前書き\n\n# 一\n\nあ\n\n## 子\n\nい\n\n# 二\n\nう";
  it("隣の同じ段の節と入れ替わる。間の空行と、終わりに改行が無いことは変わらない", () => {
    expect(apply(body, swapSection(body, 3, 1))).toBe("前書き\n\n# 二\n\nう\n\n# 一\n\nあ\n\n## 子\n\nい");
    expect(apply(body, swapSection(body, 11, -1))).toBe("前書き\n\n# 二\n\nう\n\n# 一\n\nあ\n\n## 子\n\nい");
  });
  it("隣に同じ段が無ければ動かない。見出しでない行と、コードの中の # は対象外", () => {
    expect(swapSection(body, 7, 1)).toBe("stay");
    expect(swapSection(body, 7, -1)).toBe("stay");
    expect(swapSection(body, 3, -1)).toBe("stay");
    expect(swapSection(body, 5, 1)).toBeNull();
    expect(swapSection("```\n# a\n```\n# b", 2, 1)).toBeNull();
  });
  it("詰めて書いてあっても、前の文とくっつかない", () => {
    expect(apply("# 一\nあ\n# 二\nい", swapSection("# 一\nあ\n# 二\nい", 1, 1))).toBe("# 二\nい\n\n# 一\nあ");
  });
  it("下の段の見出しの前に落としても、その節は割らない", () => {
    const b = "# 一\n\n## 子1\n\n## 子2\n\n# 二";
    expect(apply(b, moveSectionTo(b, 7, 5))).toBe("stay");
    expect(apply(b, moveSectionTo(b, 5, 3))).toBe("# 一\n\n## 子2\n\n## 子1\n\n# 二");
    expect(apply(b, moveSectionTo(b, 3, 99))).toBe("# 一\n\n## 子2\n\n# 二\n\n## 子1");
  });
  it("トグルを途中で切る時は動かさない", () => {
    const b = "# 一\n\n<details><summary>x</summary>\n\n# 二\n\n</details>\n\n# 三";
    expect(moveSectionTo(b, 1, 99)).toBe("stay");
  });
});

describe("表の行と列を動かす", () => {
  const t = "| 品 | 数 |\n| --- | --: |\n| あ | 1 |\n| い | 2 |";
  it("行は入れ替わり、見出しと端の外へは動かない", () => {
    expect(editTable(t, { kind: "moveRow", row: 1, to: 2 })).toBe("| 品 | 数 |\n| --- | --: |\n| い | 2 |\n| あ | 1 |");
    for (const [row, to] of [[0, 1], [1, 0], [2, 3]] as const) expect(editTable(t, { kind: "moveRow", row, to })).toBe(t);
  });
  it("列は、そろえ方ごと動く", () => {
    expect(editTable(t, { kind: "moveCol", col: 1, to: 0 }).split("\n").map((l) => l.replace(/ +/g, " "))).toEqual(["| 数 | 品 |", "| --: | --- |", "| 1 | あ |", "| 2 | い |"]);
    expect(editTable(t, { kind: "moveCol", col: 0, to: -1 })).toBe(t);
  });
  it("選んだセルは、改行や引用符が入っていても貼り戻せる", () => {
    const cells = [["a\nb", 'c"d'], ["", "e\tf"]];
    expect(parseTsv(toTsv(cells))).toEqual(cells);
  });
});
