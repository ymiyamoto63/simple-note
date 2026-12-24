import { describe, expect, it } from "vitest";
import { dueChoices, dueLabel, dueOf, withoutDue } from "../src/features/tasks/domain/due";
import { loosePattern } from "../src/note/find";
import { isMyTask } from "../src/features/tasks/domain/tasks";

const now = new Date(2026, 11, 23, 15); // 水曜
const ymd = (s: string, at = now) => {
  const d = dueOf(s, at)?.at;
  return d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` : null;
};

describe("期限", () => {
  it("いろいろな書き方を読む", () => {
    expect(ymd("送る 〆12/25")).toBe("2026-12-25");
    expect(ymd("送る〆切：１２月２５日")).toBe("2026-12-25");
    expect(ymd("期限:2027-01-10")).toBe("2027-1-10");
    expect(ymd("締め切り 2027年1月10日")).toBe("2027-1-10");
  });
  it("年を省いたら今日に一番近い年", () => {
    expect(ymd("〆1/10")).toBe("2027-1-10");
    expect(ymd("〆12/25", new Date(2027, 0, 5))).toBe("2026-12-25");
  });
  it("無い日付・期限でない日付は読まない", () => {
    expect(ymd("〆2/30")).toBeNull();
    expect(ymd("〆13/1")).toBeNull();
    expect(ymd("12/25 の資料")).toBeNull();
    expect(ymd("期限は1-2日で決める")).toBeNull();
  });
  it("表示", () => {
    expect(dueLabel(new Date(2026, 11, 23), now)).toBe("今日");
    expect(dueLabel(new Date(2026, 11, 20), now)).toBe("12/20（日） 3日超過");
    expect(dueLabel(new Date(2027, 0, 10), now)).toBe("2027/1/10（日）");
    expect(withoutDue("資料を 〆12/25 送る", now)).toBe("資料を 送る");
  });
  it("候補は過ぎた日と重なる日を出さず、休みの日は近い営業日にずらす", () => {
    const list = (d: Date) => dueChoices(d).map((c) => `${c.label} ${c.at.getMonth() + 1}/${c.at.getDate()}`);
    expect(list(now)).toEqual(["今日 12/23", "明日 12/24", "今週の金曜 12/25", "来週の月曜・来週の最終営業日・月末の営業日 12/28", "年明けの初日 1/4"]);
    expect(list(new Date(2026, 11, 27))).toEqual(["今日 12/27", "明日・来週の最終営業日・月末の営業日 12/28", "年明けの初日 1/4"]); // 日曜
    // 休みの無い週は今までどおり。来週の月曜が祝日なら、次の営業日
    expect(list(new Date(2026, 5, 8))).toEqual(["今日 6/8", "明日 6/9", "今週の金曜 6/12", "来週の月曜 6/15", "来週の金曜 6/19", "月末 6/30"]);
    expect(list(new Date(2026, 3, 30))).toContain("来週の最初の営業日 5/7");
    const moved = dueChoices(now).find((c) => c.label.includes("来週の最終営業日"))!;
    expect(moved.keys).toContain("来週の金曜")
  });
  it("後ろに期限があっても担当者が分かる", () => {
    expect(isMyTask("- [ ] 送る（佐藤）〆12/25", "佐藤", [])).toBe(true);
  });
});

describe("ページ内検索の言葉", () => {
  const hit = (term: string, text: string) => new RegExp(loosePattern(term), "i").exec(text)?.[0];
  it("全角半角・大文字小文字・かなカナのどれでも見つかる", () => {
    expect(hit("ガイド", "がいど")).toBe("がいど");
    expect(hit("がいど", "新ｶﾞｲﾄﾞ")).toBe("ｶﾞｲﾄﾞ");
    expect(hit("abc-1", "ＡＢＣ－１")).toBe("ＡＢＣ－１");
    expect(hit("ＡＢＣ", "abc")).toBe("abc");
    expect(hit("ぱーと", "ﾊﾟｰﾄ")).toBe("ﾊﾟｰﾄ");
  });
  it("記号はそのままの文字として探す", () => {
    expect(hit("a.b", "axb")).toBeUndefined();
    expect(hit("(1)", "(1)")).toBe("(1)");
    expect(hit("[x]|", "[x]|")).toBe("[x]|");
  });
});
