import { describe, expect, it } from "vitest";
import { merge3 } from "../src/note/merge";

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
