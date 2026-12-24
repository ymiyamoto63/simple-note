import { describe, expect, it } from "vitest";
import { findCommands } from "../src/features/search/domain/commands";
import { summaryOf, summaryPath } from "../src/note/workspace";

const all = [
  { label: "発表する", keys: "slide スライド" },
  { label: "このページを複製", keys: "duplicate 複製" },
  { label: "決定事項", keys: "decision 未決" },
];
const names = (q: string) => findCommands(q, all).map((c) => c.label);

describe("検索欄から呼べる操作", () => {
  it("名前か別の呼び方の、始まりの一致だけで出す", () => {
    expect(names("発表")).toEqual(["発表する"]);
    expect(names("すらいど")).toEqual(["発表する"]);
    expect(names("SLIDE")).toEqual(["発表する"]);
    expect(names("未決")).toEqual(["決定事項"]);
    expect(names("ページを")).toEqual([]);
    expect(names("発表会の準備")).toEqual([]);
  });
  it("1文字では出さない", () => expect(names("発")).toEqual([]));
});

describe("ワークスペースのまとめの URL", () => {
  it("記号や入れ子を含む名前でも元に戻る", () => {
    for (const ws of ["開発", "開発/受発注 100%", "A&B/C#1?"]) {
      expect(summaryPath(ws)).toMatch(/^\/w\/[^#?]+$/);
      expect(summaryOf(summaryPath(ws))).toBe(ws);
    }
  });
  it("ほかの画面や壊れた URL は null", () => {
    expect(summaryOf("/p/abc")).toBeNull();
    expect(summaryOf("/w/%E3%81")).toBeNull();
    expect(summaryOf("/w/")).toBeNull();
  });
});
