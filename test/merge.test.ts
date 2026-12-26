import { describe, expect, it } from "vitest";
import { foldSame, joinParts, lineDiff, merge3, mergeParts } from "../src/note/merge";

describe("merge3", () => {
  it("別の行の変更は黙って統合する", () => {
    expect(merge3("a\nb\nc", "A\nb\nc", "a\nb\nC")).toBe("A\nb\nC");
  });
  it("同じ行がぶつかったら null", () => {
    expect(merge3("a\nb\nc", "a\nX\nc", "a\nY\nc")).toBeNull();
  });
  it("同じ変更は衝突にしない", () => {
    expect(merge3("a\nb", "a\nZ", "a\nZ")).toBe("a\nZ");
  });
});

describe("ぶつかった所ごとに選ぶ", () => {
  const parts = mergeParts("1\n-\n2\n-\n3", "1自\n-\n2\n-\n3自", "1相\n-\n2相\n-\n3相");
  it("ぶつかっていない行には、どちらの変更も入る", () => {
    expect(joinParts(parts, ["mine", "theirs"])).toBe("1自\n-\n2相\n-\n3相");
    expect(joinParts(parts, ["both", "mine"])).toBe("1相\n1自\n-\n2相\n-\n3自");
  });
  it("片方が行を消していても選べる", () => {
    const cut = mergeParts("a\nb\nc", "a\nc", "a\nB\nc");
    expect(joinParts(cut, ["mine"])).toBe("a\nc");
    expect(joinParts(cut, ["theirs"])).toBe("a\nB\nc");
  });
});

it("差分は、変わった所の前後だけを残してたたむ", () => {
  const a = Array.from({ length: 20 }, (_, i) => String(i));
  const groups = foldSame(lineDiff(a.join("\n"), a.map((l) => (l === "10" ? "変" : l)).join("\n")));
  expect(groups.map((g) => [g.hidden, g.lines.length])).toEqual([[true, 8], [false, 6], [true, 7]]);
  expect(groups.flatMap((g) => g.lines)).toHaveLength(21);
  // 1行だけは隠さない
  expect(foldSame(lineDiff("1\n2\n3\n4", "1\n2\n3\n変")).some((g) => g.hidden)).toBe(false);
});
