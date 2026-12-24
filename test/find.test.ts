import { describe, expect, it } from "vitest";
import { findTerms, locate } from "../src/note/find";
import { matcher, parsePeriod, parseQuery } from "../src/features/search/domain/query";

const texts = (body: string, terms: string[]) => findTerms(body, terms).map((r) => body.slice(r.from, r.to));

describe("検索した言葉の位置", () => {
  it("全角半角・大文字小文字・かなカナの違いを越えて、元の本文の位置を返す", () => {
    expect(texts("ＡＢＣ社の㍿資料とｶﾞｲﾄﾞ", ["abc", "がいど"])).toEqual(["ＡＢＣ", "ｶﾞｲﾄﾞ"]);
    expect(texts("㍿テスト", ["てすと"])).toEqual(["テスト"]);
  });
  it("リンクの URL とタグの中は見ない", () => {
    expect(findTerms("[資料](/p/abc) <summary>x</summary>", ["abc"])).toEqual([]);
    expect(findTerms("[資料](/p/abc) <summary>x</summary>", ["summary"])).toEqual([]);
  });
  it("先頭は最初の語の最初の出現。行の指定があればその行を出す", () => {
    const body = "予算\n- [ ] 見積もり\n予算の見積もり";
    expect(locate(body, { terms: ["見積", "予算"] })!.main.from).toBe(body.indexOf("見積"));
    expect(locate(body, { line: "予算の見積もり" })!.main).toEqual({ from: body.length - 7, to: body.length });
    expect(locate(body, { terms: ["無い"] })).toBeNull();
    expect(locate(body, { line: "消えた行", terms: ["見積"] })!.main.from).toBe(body.indexOf("見積"));
  });
});

describe("検索の絞り込み", () => {
  const now = new Date(2026, 11, 23, 12); // 水曜
  const day = (m: number, d: number, y = 2026) => new Date(y, m - 1, d).getTime();
  it("期間を読む（週は月曜から）", () => {
    expect(parsePeriod("今週", now)).toEqual({ from: day(12, 21), to: day(12, 28) });
    expect(parsePeriod("今週", new Date(2026, 11, 27))).toEqual({ from: day(12, 21), to: day(12, 28) });
    expect(parsePeriod("先月", now)).toEqual({ from: day(11, 1), to: day(12, 1) });
    expect(parsePeriod("7日", now)).toEqual({ from: day(12, 17), to: day(12, 24) });
    expect(parsePeriod("12/25", now)).toEqual({ from: day(12, 25, 2025), to: day(12, 26, 2025) });
    expect(parsePeriod("2026-11", now)).toEqual({ from: day(11, 1), to: day(12, 1) });
    expect(parsePeriod("そのうち", now)).toBeNull();
  });
  it("語と絞り込みを分ける。読めない期間は普通の言葉として探す", () => {
    expect(parseQuery("予算 in:開発 by:佐藤 更新：今日", now)).toMatchObject({ terms: ["予算"], folder: "開発", by: "佐藤", updated: { from: day(12, 23), to: day(12, 24) }, text: "予算" });
    expect(parseQuery("更新:未定", now)).toMatchObject({ terms: ["更新:未定"], updated: null });
  });
  it("ワークスペースは配下も含み、名前は一部でも合う", () => {
    const p = { folder: "開発/設計", updatedBy: "佐藤 太郎", updatedAt: day(12, 22) };
    const m = (q: string) => matcher(parseQuery(q, now))(p);
    expect(m("in:開発")).toBe(true);
    expect(m("in:開")).toBe(false);
    expect(m("by:佐藤 更新:今週")).toBe(true);
    expect(m("by:鈴木")).toBe(false);
    expect(m("更新:今日")).toBe(false);
  });
});
