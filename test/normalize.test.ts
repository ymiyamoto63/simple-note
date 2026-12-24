import { describe, expect, it } from "vitest";
import { fold, fuzzyScore } from "../src/note/normalize";

describe("検索の正規化", () => {
  it("全角英数・半角カナ・カタカナを揃える", () => {
    expect(fold("ＡＢＣ ｶﾀｶﾅ ギジロク")).toBe("abc かたかな ぎじろく");
  });
  it("部分一致はあいまい一致より上", () => {
    expect(fuzzyScore("議事", "議事録")).toBeGreaterThan(fuzzyScore("議録", "議事録"));
    expect(fuzzyScore("議録", "議事録")).toBeGreaterThan(0);
    expect(fuzzyScore("xyz", "議事録")).toBe(0);
  });
});
