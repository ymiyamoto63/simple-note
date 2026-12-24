import { markdownLanguage } from "@codemirror/lang-markdown";
import { describe, expect, it } from "vitest";
import { cjkMarkdown } from "../src/editor/cjk";
import { findTerms, loosePattern } from "../src/note/find";
import { markerFromFullwidth, nextDotLine } from "../src/note/fullwidth";
import { finder } from "../src/note/loose";
import { searchFold } from "../src/note/normalize";
import { sameName } from "../src/note/people";
import { hasJapanese, wordAt, wordStop } from "../src/note/words";

const parser = (markdownLanguage.parser as unknown as { configure(c: unknown): typeof markdownLanguage.parser }).configure(cjkMarkdown);
/** 読み取った要素のうち、name のものの文字 */
function nodes(text: string, name: string) {
  const out: string[] = [];
  parser.parse(text).iterate({ enter: (n) => void (n.name === name && out.push(text.slice(n.from, n.to))) });
  return out;
}

describe("日本語の中の強調", () => {
  it.each([
    ["重要なのは**「納期」**です", ["**「納期」**"]],
    ["**注意：**必ず読む", ["**注意：**"]],
    ["価格は**100円（税込）**になります", ["**100円（税込）**"]],
    ["価格は**(税込)**です", ["**(税込)**"]],
    ["これは**重要**です", ["**重要**"]],
    ["**「甲」**と**「乙」**", ["**「甲」**", "**「乙」**"]],
    ["です。**「甲」**、**「乙」**。", ["**「甲」**", "**「乙」**"]],
    ["a**b**c ** x **", ["**b**"]],
    ["foo**(bar)**baz", []],
    ["** 空白 **", []],
  ])("%s", (text, want) => expect(nodes(text, "StrongEmphasis")).toEqual(want));
  it("斜体と取り消し線も同じ。語の途中の _ は飾りにしない", () => {
    expect(nodes("これは*「強調」*です", "Emphasis")).toEqual(["*「強調」*"]);
    expect(nodes("金額は~~「旧」~~新", "Strikethrough")).toEqual(["~~「旧」~~"]);
    expect(nodes("表のuser_id_名を", "Emphasis")).toEqual([]);
  });
});

describe("日本語に続く URL", () => {
  it.each([
    ["https://example.com/docsを見てください", "https://example.com/docs"],
    ["（https://example.com/a）を見る", "https://example.com/a"],
    ["詳細はhttps://example.com/b。以上", "https://example.com/b"],
    ["https://example.com/a?x=1&y=2、次", "https://example.com/a?x=1&y=2"],
    ["https://example.com/a(b) です", "https://example.com/a(b)"],
    ["www.example.com　全角空白", "www.example.com"],
    ["連絡先 sato@example.com まで", "sato@example.com"],
  ])("%s", (text, want) => expect(nodes(text, "URL")).toEqual([want]));
  it.each([
    ["http://note-server:8080/p/abc を見る", "http://note-server:8080/p/abc"],
    ["（http://localhost:8790/a）", "http://localhost:8790/a"],
    ["http://note-serverを開く", "http://note-server"],
    ["見て (http://srv/a_(1)).", "http://srv/a_(1)"],
    ["http://srv/a/b.html?x=1#y。", "http://srv/a/b.html?x=1#y"],
    ["http://example.com:80/a", "http://example.com:80/a"],
  ])("社内のサーバー名: %s", (text, want) => expect(nodes(text, "URL")).toEqual([want]));
  it.each(["http://", "http://user:pass", "xhttp://srv/a"])("URL ではない: %s", (text) => expect(nodes(text, "URL")).toEqual([]));
  it("[名前](URL) の URL は変えない", () => expect(nodes("[資料](https://example.com/資料)", "URL")).toEqual(["https://example.com/資料"]));
});

describe("単語", () => {
  const s = "議事録を佐藤さんに共有しました。";
  it("押した所の単語だけを選ぶ。日本語でなければ標準に任せる", () => {
    expect(wordAt(s, 1, 1)).toEqual({ from: 0, to: 3 });
    expect(wordAt(s, 5, 1)).toEqual({ from: 4, to: 6 });
    expect(wordAt(s, s.length, -1)).toBeNull();
    expect(wordAt("hello world", 2, 1)).toBeNull();
    expect(wordAt("한국어", 1, 1)).toBeNull();
  });
  it("次の区切りで止まり、英語だけの所と空白は元のまま", () => {
    expect(wordStop(s, 0, 15)).toBe(3);
    expect(wordStop(s, 15, 0)).toBeGreaterThan(9);
    expect(wordStop("hello world", 0, 5)).toBe(5);
    expect(wordStop("a 議事録です", 1, 7)).toBe(5);
  });
});

it("人名の漢字（﨑）も日本語とみなし、ハングルは含めない", () => {
  expect(hasJapanese("\ufa11")).toBe(true);
  expect(hasJapanese("한국어 abc")).toBe(false);
});

describe("全角のままの記号", () => {
  it.each([
    ["＃　", "# "],
    ["＃＃ ", "## "],
    ["#　", "# "],
    ["・　", "- "],
    ["ー ", "- "],
    ["  ・ ", "  - "],
    ["１．　", "1. "],
    ["１。", null],
    ["１。　", "1. "],
    ["１２）　", "12) "],
    ["＞　", "> "],
    ["- ［　］　", "- [ ] "],
    ["・［ｘ］ ", "- [x] "],
    ["# ", null],
    ["- ", null],
    ["・項目　", null],
    ["２０２６　", null],
  ])("%s → %s", (from, to) => expect(markerFromFullwidth(from)).toBe(to));
  it("「・」の行は Enter で続け、空なら終える", () => {
    expect(nextDotLine("・項目", 3)).toBe("・");
    expect(nextDotLine("　・項目", 4)).toBe("　・");
    expect(nextDotLine("・", 1)).toBe("");
    expect(nextDotLine("・項目", 0)).toBeNull();
    expect(nextDotLine("甲・乙", 3)).toBeNull();
  });
});

describe("表記の揺れ", () => {
  const hit = (q: string, text: string) => !!finder(q)!(searchFold(text), 0);
  it.each([
    ["ユーザー", "ユーザ一覧"],
    ["ユーザ", "ユーザー一覧"],
    ["サーバ室", "サーバー室"],
    ["高橋", "髙橋様"],
    ["髙橋", "高橋様"],
    ["山崎", "山﨑様"],
    ["渡辺", "渡邊様"],
    ["打合せ", "打ち合わせ"],
    ["打ち合わせ", "打合せ"],
    ["取消", "取り消し"],
    ["定例打合せ資料", "定例打ち合わせ資料"],
    ["受付～完了", "受付〜完了"],
  ])("%s で %s が見つかる", (q, text) => {
    expect(hit(q, text)).toBe(true);
    expect(new RegExp(loosePattern(q), "giu").test(text)).toBe(true);
    expect(findTerms(text, [q])).toHaveLength(1);
  });
  it("短い語の「ー」は省かない。違う言葉は拾わない", () => {
    expect(hit("キー", "きのう")).toBe(false);
    expect(hit("打合せ", "打撃")).toBe(false);
    expect(new RegExp(loosePattern("センター"), "giu").test("せんたく")).toBe(false);
    expect("ユーザの画面とユーザー".match(new RegExp(loosePattern("ユーザー"), "giu"))).toEqual(["ユーザ", "ユーザー"]);
  });
  it("人の見分けには使わない", () => expect(sameName("斉藤", "斎藤")).toBe(false));
});
