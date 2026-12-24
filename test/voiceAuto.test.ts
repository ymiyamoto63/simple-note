import { describe, expect, it } from "vitest";
import { acceptPolish, autoPunctuate, paragraphBreak, PARAGRAPH_PAUSE } from "../src/features/voice/editor/voiceAuto";

describe("音声入力の自動整形", () => {
  it("文末らしければ。問いかけなら？それ以外は、", () => {
    expect(autoPunctuate("よろしくお願いします")).toBe("よろしくお願いします。");
    expect(autoPunctuate("資料は届きましたか")).toBe("資料は届きましたか？");
    expect(autoPunctuate("来週の予定について")).toBe("来週の予定について、");
    expect(autoPunctuate("終わった")).toBe("終わった。");
  });
  it("もう記号や改行で終わっていればそのまま", () => {
    expect(autoPunctuate("以上。")).toBe("以上。");
    expect(autoPunctuate("見出し\n")).toBe("見出し\n");
    expect(autoPunctuate("「確認」")).toBe("「確認」");
    expect(autoPunctuate("")).toBe("");
  });
  it("長く黙ったあと、前が文末なら改行", () => {
    expect(paragraphBreak("。", PARAGRAPH_PAUSE)).toBe(true);
    expect(paragraphBreak("、", PARAGRAPH_PAUSE + 1000)).toBe(false);
    expect(paragraphBreak("。", 1000)).toBe(false);
  });
  it("清書は直しの範囲だけ採る", () => {
    expect(acceptPolish("機会学習の話です", "機械学習の話です。")).toBe(true);
    expect(acceptPolish("今日は、晴れです。明日は雨", "今日は晴れです。\n明日は雨。")).toBe(true);
    expect(acceptPolish("今日は晴れです", "今日は晴れです")).toBe(false);
    expect(acceptPolish("今日は晴れです", "了解しました。清書した文はこちらです：今日は晴れです。")).toBe(false);
    expect(acceptPolish("会議の議事録を共有します", "全然違う内容")).toBe(false);
    expect(acceptPolish("今日は晴れです", null)).toBe(false);
  });
});
