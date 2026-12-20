import { describe, expect, it } from "vitest";
import { parseVoice, toHiragana, toKatakana } from "../src/editor/voiceCommands";

const text = (s: string) => {
  const p = parseVoice(s);
  return p.kind === "text" ? p.text : p;
};

describe("音声入力の言葉のコマンド", () => {
  it("文の中の記号の言い方を記号にする", () => {
    expect(text("はい読点わかりました句点")).toBe("はい、わかりました。");
    expect(text("本日の議題改行新しい段落以上")).toBe("本日の議題\n\n\n以上");
    expect(text("本当疑問符すごい感嘆符")).toBe("本当？すごい！");
    expect(text("かぎかっこ確認かぎかっこ閉じ")).toBe("「確認」");
    expect(text("鍵括弧確認鍵括弧閉じ")).toBe("「確認」");
    expect(text("括弧注括弧閉じ")).toBe("（注）");
  });
  it("「改行」が「開業」と認識されても、言い終わりなら改行にする", () => {
    expect(text("開業")).toBe("\n");
    expect(text("開業。")).toBe("\n");
    expect(text("今日の議題、開業")).toBe("今日の議題\n");
    expect(text("今日の議題かいぎょう次")).toBe("今日の議題\n次");
    expect(text("改行。")).toBe("\n");
    expect(text("来月開業する店")).toBe("来月開業する店");
  });
  it("ふだんの言葉は記号にしない", () => {
    expect(text("かっこいいデザイン")).toBe("かっこいいデザイン");
    expect(text("まるで点数のよう")).toBe("まるで点数のよう");
  });
  it("短い記号は、それだけを言ったときだけ", () => {
    expect(text("まる")).toBe("。");
    expect(text("丸。")).toBe("。");
    expect(text("てん")).toBe("、");
    expect(text("はてな")).toBe("？");
  });
  it("認識が付けた句読点を記号の前で重ねない", () => {
    expect(text("今日は。改行")).toBe("今日は\n");
    expect(text("今日は、句点")).toBe("今日は。");
  });
  it("それだけを言ったときのコマンド", () => {
    expect(parseVoice("変換")).toEqual({ kind: "command", command: "next" });
    expect(parseVoice("変換。")).toEqual({ kind: "command", command: "next" });
    expect(parseVoice("カタカナにして")).toEqual({ kind: "command", command: "katakana" });
    expect(parseVoice("ひらがなに変換")).toEqual({ kind: "command", command: "hiragana" });
    expect(parseVoice("取り消し")).toEqual({ kind: "command", command: "undo" });
    expect(parseVoice("変換して保存")).toEqual({ kind: "text", text: "変換して保存" });
  });
  it("かなの変換", () => {
    expect(toKatakana("ぷりんたー、です")).toBe("プリンター、デス");
    expect(toHiragana("プリンター漢字")).toBe("ぷりんたー漢字");
  });
});
