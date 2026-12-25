import { describe, expect, it } from "vitest";
import { dayOf } from "../shared/due";
import { dayWidth, isNumberColumn, readSchedule, scheduleColumns, ticks } from "../src/features/schedule/domain/schedule";

const now = new Date(2026, 11, 24);
const ymd = (d: Date | null) => d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const HEAD = ["No", "作業", "担当", "開始", "終了", "進捗"];
const read = (rows: string[][], head = HEAD) => readSchedule(rows, scheduleColumns(head)!, now)!;

describe("予定表として読む", () => {
  it("日付だけのセルを読む。年を省いたら近い年、無い日付や余計な文字は読まない", () => {
    expect(ymd(dayOf("12/25", now))).toBe("2026-12-25");
    expect(ymd(dayOf("1月10日（日）", now))).toBe("2027-1-10");
    expect(ymd(dayOf("２０２６／１２／１", now))).toBe("2026-12-1");
    expect(dayOf("2/30", now)).toBeNull();
    expect(dayOf("12/25ごろ", now)).toBeNull();
  });

  it("開始と終了の列がある表だけが対象", () => {
    expect(scheduleColumns(HEAD)).toEqual({ no: 0, name: 1, who: 2, start: 3, end: 4, doneStart: -1, doneEnd: -1, progress: 5 });
    expect(scheduleColumns(["機能", "**開始日**", "期限"])).toMatchObject({ name: 0, start: 1, end: 2, who: -1 });
    expect(scheduleColumns(["日付", "内容"])).toBeNull();
    expect(["No.", "番号", "WBS"].every(isNumberColumn)).toBe(true);
    expect(isNumberColumn("人数")).toBe(false);
  });

  it("作業・マイルストーン・見出しを見分け、番号の下の期間をまとめる", () => {
    const s = read([
      ["1", "設計", "", "", "", ""],
      ["1.1", "要件定義", "佐藤", "12/1", "12/11", "100%"],
      ["1.2", "基本設計", "鈴木", "12/14", "12/23", "60%"],
      ["1.3", "設計レビュー", "", "", "12/25", ""],
      ["2", "開発", "", "", "", ""],
      ["2.1", "実装", "田中", "12/28", "1/15", "0%"],
      ["", "", "", "", "", ""],
      ["10", "別の作業", "", "", "", ""],
    ]);
    expect(s.rows.map((r) => r.kind)).toEqual(["group", "task", "task", "milestone", "group", "task", "group"]);
    expect([ymd(s.rows[0].from), ymd(s.rows[0].to)]).toEqual(["2026-12-1", "2026-12-25"]);
    expect(ymd(s.rows[5].to)).toBe("2027-1-15");
    expect(s.rows[6].from).toBeNull(); // 「1」の下に「10」を数えない
    expect(s.rows.map((r) => r.late)).toEqual([false, false, true, false, false, false, false]);
    expect(s.rows.map((r) => r.depth)).toEqual([0, 1, 1, 1, 0, 1, 0]);
    expect([ymd(s.from), ymd(s.to)]).toEqual(["2026-11-29", "2027-1-18"]);
    expect(s.days).toBe(51);
  });

  it("番号が無ければ、次の見出しまでをまとめる", () => {
    const s = read([["設計", "", ""], ["要件", "12/1", "12/3"], ["開発", "", ""], ["実装", "12/4", "12/9"]], ["作業", "開始", "終了"]);
    expect(ymd(s.rows[0].to)).toBe("2026-12-3");
    expect(s.rows[1].depth).toBe(1);
    expect(s.rows.some((r) => r.late)).toBe(false); // 進捗の列が無ければ遅れは分からない
  });

  it("読めない日付や逆の期間は印を付け、期間に含めない", () => {
    const s = read([["", "A", "", "12/1", "12/3", "完了"], ["", "B", "", "未定", "12/9", ""], ["", "C", "", "2026-12-9", "2026-12-1", ""]]);
    expect(s.rows.map((r) => r.bad)).toEqual([false, true, true]);
    expect(s.rows[0].progress).toBe(100);
    expect(ymd(s.to)).toBe("2026-12-6");
    expect(readSchedule([["", "A", "", "", "", ""]], scheduleColumns(HEAD)!, now)).toBeNull();
  });

  it("計画と実績の日付を分けた表では、計画で棒を出し、実績を別に持つ", () => {
    const head = ["作業", "計画開始", "計画終了", "実績開始", "実績終了", "進捗"];
    expect(scheduleColumns(head)).toMatchObject({ name: 0, start: 1, end: 2, doneStart: 3, doneEnd: 4 });
    expect(scheduleColumns(["作業", "開始(実績)", "開始(計画)", "終了(実績)", "終了(計画)"])).toMatchObject({ start: 2, end: 4, doneStart: 1, doneEnd: 3 });
    expect(scheduleColumns(["作業", "開始", "終了", "実績開始日", "実績完了日", "実績工数"])).toMatchObject({ start: 1, end: 2, doneStart: 3, doneEnd: 4 });
    expect(scheduleColumns(["作業", "開始実績", "終了実績"])).toMatchObject({ start: 1, end: 2, doneStart: -1, doneEnd: -1 });
    const { rows, to } = read(
      [
        ["A", "12/1", "12/4", "12/2", "12/8", "100%"],
        ["B", "12/7", "12/11", "12/9", "", "50%"],
        ["C", "12/14", "12/30", "", "", ""],
        ["計画外", "", "", "12/20", "12/27", ""],
        ["D", "12/14", "12/18", "12/18", "12/15", "0%"],
      ],
      head,
    );
    expect(rows.map((r) => [r.kind, ymd(r.from), r.actual && ymd(r.actual.from), r.actual && ymd(r.actual.to), r.actual?.open, r.badActual, r.late])).toEqual([
      ["task", "2026-12-1", "2026-12-2", "2026-12-8", false, false, false],
      ["task", "2026-12-7", "2026-12-9", "2026-12-24", true, false, true],
      ["task", "2026-12-14", null, null, undefined, false, false],
      ["task", null, "2026-12-20", "2026-12-27", false, false, false],
      ["task", "2026-12-14", null, null, undefined, true, false],
    ]);
    expect(ymd(to)).toBe("2027-1-2");
  });

  it("目盛りは期間の長さで変わる", () => {
    const from = new Date(2026, 11, 1);
    expect(ticks({ from, days: 10 }, dayWidth(10))).toHaveLength(10);
    expect(ticks({ from, days: 60 }, dayWidth(60)).filter((t) => t.label)[0].label).toBe("12/7");
    expect(ticks({ from, days: 300 }, dayWidth(300)).map((t) => t.label).slice(0, 3)).toEqual(["12月", "2027年", "2月"]);
    expect(dayWidth(20000) * 20000).toBeLessThanOrEqual(6000.1);
  });
});
