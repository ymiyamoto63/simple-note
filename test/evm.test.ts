import { describe, expect, it } from "vitest";
import type { Page } from "../shared/types";
import { basisOf, basisText, type EvmRow, evmColumns, evmTable, isHandIssue, isOff, isMoneyIssue, levelOf, metrics, plannedShare, readEvm, round2, totalOf } from "../src/features/evm/domain/evm";
import { buildRates, rateFor, ratesOf, readSheet, sameRank } from "../src/features/evm/domain/rates";
import { isMoved, judgedAt, judgePrompt, putJudge, readAnswer, readBook } from "../src/features/evm/domain/judge";
import { evmTables, type Timesheets } from "../src/features/evm/domain/timesheet";
import { pastRows } from "../src/features/evm/domain/past";
import { forecast } from "../src/features/evm/domain/forecast";
import { type Point, pointsOf, recordChange, recordColumns, recordedTable } from "../src/features/evm/domain/record";
import { toHours } from "../src/features/evm/domain/toHours";
import { TERM_EXAMPLE, TERM_GROUPS } from "../src/features/evm/domain/terms";
import { splitRow } from "../src/features/tables/domain/table";

const now = new Date(2026, 11, 25);
const HEAD = ["No", "作業", "担当", "開始", "終了", "計画工数(人日)", "実績工数(人日)", "進捗"];
const ROWS = [
  ["1", "設計", "", "", "", "", "", ""],
  ["1.1", "要件定義", "佐藤", "12/7", "12/11", "10", "11", "100%"],
  ["1.2", "基本設計", "鈴木", "12/14", "12/25", "20", "18人日", "80%"],
  ["2", "開発", "", "", "", "", "", ""],
  ["2.1", "実装", "田中", "12/21", "1/15", "30", "7", "20%"],
];
// 単価はすべて架空の値
const SHEET = `| ランク | 単価 |
| --- | ---: |
| 標準単価 | ￥1,000,000 |
| A1/B1 | ¥1,200,000 |
| C | 80万円 |

1人月：20人日

| 名前 | ランク | 個別の単価 |
| --- | --- | ---: |
| 佐藤 太郎 | B1 | |
| 鈴木 | C | 1,400,000 |
| 田中 | C | |
| 高橋 | | |`;
const rates = buildRates([readSheet({ id: "R", body: SHEET })]);
const col = evmColumns(HEAD)!;
const read = (rows: string[][], c = col) => readEvm(rows, c, now, rates, now);

describe("工数管理表", () => {
  it("予定表の列に、計画工数・実績工数・進捗がそろった表だけを扱う", () => {
    expect(col).toMatchObject({ plan: 5, actual: 6, unit: "人日", mixed: false });
    expect(evmColumns(["作業", "予定開始", "予定終了", "予定工数（人時）", "実工数", "進捗"])).toMatchObject({ start: 1, end: 2, plan: 3, actual: 4, unit: "人時" });
    expect(evmColumns(["作業", "開始", "終了", "計画工数(人日)", "実績工数(h)", "進捗"])).toMatchObject({ mixed: true });
    expect(evmColumns(["作業", "開始", "終了", "進捗"])).toBeNull();
    expect(evmColumns(["作業", "開始", "終了", "計画工数", "実績工数"])).toBeNull();
    expect(evmColumns(splitRow(evmTable().split("\n")[0]))).not.toBeNull();
  });

  it("要件の計算例と同じ値になる", () => {
    const rows = read(ROWS);
    const m = metrics(totalOf(rows, false));
    expect(m).toMatchObject({ bac: 60, pv: 40, ev: 32, ac: 36, sv: -8, cv: -4, spi: 0.8 });
    expect(m.cpi).toBeCloseTo(0.889, 3);
    expect(m.eac).toBeCloseTo(67.5);
    expect(m.etc).toBeCloseTo(31.5);
    expect(m.vac).toBeCloseTo(-7.5);
    expect(m.tcpi).toBeCloseTo(28 / 24);
    expect(rows[0]).toMatchObject({ kind: "group", effort: { bac: 30, pv: 30, ev: 26, ac: 29 } });
    expect(rows.map((r) => r.issues)).toEqual([[], ["handUsed"], ["handUsed"], [], ["handUsed"]]);
  });

  it("金額は、作業ごとに担当の単価を掛けてから足す", () => {
    const rows = read(ROWS);
    // 1人日あたり 佐藤 6万、鈴木 7万（個別）、田中 4万
    expect(totalOf(rows, true)).toEqual({ bac: 3_200_000, pv: 2_400_000, ev: 1_960_000, ac: 2_200_000 });
    expect(rows[3].money?.bac).toBe(1_200_000);
  });

  it("PV は営業日で等分する。土日・祝日・年末年始は数えない", () => {
    const d = (m: number, day: number, y = 2026) => new Date(y, m - 1, day);
    expect(plannedShare(d(12, 21), d(1, 15, 2027), d(12, 25))).toBeCloseTo(5 / 15);
    expect(plannedShare(d(12, 21), d(1, 15, 2027), d(1, 3, 2027))).toBeCloseTo(6 / 15);
    expect(plannedShare(d(12, 21), d(12, 25), d(12, 20))).toBe(0);
    expect(plannedShare(d(12, 21), d(12, 25), d(12, 25))).toBe(1);
    expect(plannedShare(d(12, 26), d(12, 27), d(12, 26))).toBe(0.5); // 土日だけ
    expect(plannedShare(d(1, 1), d(12, 31, 9999), d(12, 25))).toBeLessThan(0.001);
  });

  it("計算に入らない行や、読めない値を黙って飛ばさない", () => {
    const of = (...cells: string[]) => read([["", "A", "佐藤", ...cells]])[0].issues;
    expect(of("", "", "5", "", "")).toEqual(["noDate"]);
    expect(of("12/9", "2026-12-1", "5", "", "")).toEqual(["badDate"]);
    expect(of("12/1", "12/9", "", "3", "10%")).toEqual(["handUsed", "noPlan"]);
    expect(of("12/1", "12/9", "5", "3", "")).toEqual(["handUsed", "noProgress"]);
    expect(of("12/1", "12/9", "5", "3", "半分")).toEqual(["handUsed", "badProgress"]);
    expect(of("12/1", "12/9", "未定", "", "")).toEqual(["badEffort"]);
    expect(of("12/1", "12/9", "8h", "", "")).toEqual(["badEffort"]); // 表の単位は人日
    const both = read([["1", "親", "", "", "", "99", "99", ""], ["1.1", "子", "佐藤", "12/1", "12/9", "5", "1", "50%"]]);
    expect(both[0].issues).toEqual(["both", "handActual"]);
    expect(totalOf(both, false)).toMatchObject({ bac: 5, ac: 1 });
  });

  it("開始と終了を計画と実績に分けた表は、計画の日付で計算する", () => {
    const c = evmColumns(splitRow(evmTable().replaceAll("人時", "人日").split("\n")[0]))!;
    expect(c).toMatchObject({ start: 3, end: 4, doneStart: 5, doneEnd: 6, plan: 7, actual: 8, progress: 9 });
    const split = (a: string, b: string, done = "") => ROWS.map((r) => [...r.slice(0, 5), r[5] && a, r[5] && b, ...r.slice(5, 7), r[5] && (done || r[7])]);
    expect(totalOf(read(split("12/1", ""), c), false)).toEqual(totalOf(read(ROWS), false));
    const issues = (rows: string[][]) => read(rows, c).map((r) => r.issues.filter((i) => !isHandIssue(i)));
    expect(issues(split("12/1", "")).flat()).toEqual([]);
    expect(issues(split("12/1", "12/9"))).toEqual([[], [], ["notDone"], [], ["notDone"]]);
    expect(issues(split("12/9", "12/1", "100%"))[1]).toEqual(["badActualDate"]);
    // 実績の日付だけの行は、見出しとみなさない
    expect(read([["", "計画外", "", "", "", "12/1", "", "", "", ""], ["", "A", "", "12/1", "12/2", "", "", "3", "", ""]], c).map((r) => r.kind)).toEqual(["task", "task"]);
  });

  it("番号が無ければ、次の見出しまでをまとめる。空の行は数えない", () => {
    const rows = read([["", "設計", "", "", "", "", "", ""], ["", "A", "", "12/1", "12/2", "3", "", ""], ["", "", "", "", "", "", "", ""], ["", "開発", "", "", "", "", "", ""], ["", "B", "", "12/1", "12/2", "4", "", ""]]);
    expect(rows.map((r) => r.kind)).toEqual(["group", "task", null, "group", "task"]);
    expect(rows.map((r) => r.effort.bac)).toEqual([3, 3, 0, 4, 4]);
  });

  it("まとめの行の担当を、担当が空の下の行に引き継ぐ。単価にも使う", () => {
    const rows = read([["1", "設計", "田中", "", "", "", "", ""], ["1.1", "A", "", "12/1", "12/2", "3", "", ""], ["1.2", "B", "佐藤", "12/1", "12/2", "3", "", ""], ["1.3", "C", "", "", "", "", "", ""], ["1.3.1", "D", "", "12/1", "12/2", "1", "", ""], ["2", "E", "", "12/1", "12/2", "1", "", ""]]);
    expect(rows.map((r) => [r.who, r.whoFrom])).toEqual([["田中", ""], ["田中", "設計"], ["佐藤", ""], ["田中", "設計"], ["田中", "設計"], ["", ""]]);
    expect(rows[1].money?.bac).toBe(120_000);
    expect(rows[1].issues).toEqual([]);
    expect(rows.map((r) => r.parents)).toEqual([[], [0], [0], [0], [0, 3], []]);
    expect(rows.map((r) => r.group?.add ?? null)).toEqual([{ row: 4, no: "1.4" }, null, null, { row: 4, no: "1.3.2" }, null, null]);
  });

  it("まとめの行の期間は下の作業から出し、書いてある日付は使わず知らせる", () => {
    const c = evmColumns(splitRow(evmTable().split("\n")[0]))!;
    const make = (...b: string[]) => read([["1", "設計", "", "11/1", "12/25", "11/1", "", "", "", ""], ["1.1", "A", "", "2026-12-25", "2026-12-31", "2026-12-24", "2026-12-28", "5", "", "100%"], ["1.2", "B", "", "2027-01-01", "2027-01-10", ...b, "8", "", ""]], c)[0];
    const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);
    expect(make("", "").group).toEqual({ count: 2, start: d(2026, 12, 25), end: d(2027, 1, 10), doneStart: d(2026, 12, 24), doneEnd: null, add: { row: 2, no: "1.3" } });
    expect(make("2027-01-02", "2027-01-09").group?.doneEnd).toEqual(d(2027, 1, 9));
    expect(make("", "").issues).toEqual(["both"]);
  });

  it("割れない指標は出さない", () => {
    expect(metrics({ bac: 10, pv: 0, ev: 0, ac: 0 })).toMatchObject({ spi: null, cpi: null, eac: null, vac: null, tcpi: 1 });
    expect(metrics({ bac: 10, pv: 10, ev: 0, ac: 12 })).toMatchObject({ spi: 0, cpi: 0, eac: null, tcpi: null });
    expect([1, 0.996, 0.99, 0.9, 0.89, null].map(levelOf)).toEqual(["", "", "warn", "warn", "bad", ""]);
  });

  it("用語の説明は全部の指標にあり、例の答えが実際の計算と合う", () => {
    const m = metrics(TERM_EXAMPLE);
    const terms = TERM_GROUPS.flatMap((g) => g.terms);
    expect(terms.map((t) => t.key).toSorted()).toEqual(Object.keys(m).filter((k) => k !== "done").toSorted());
    for (const t of terms) {
      const answer = Number(t.example.split("=").at(-1)?.replace("−", "-"));
      expect([t.key, answer]).toEqual([t.key, round2(m[t.key] ?? NaN)]);
    }
  });

  it("基準日の行を読む。読めなければ今日にして知らせる", () => {
    expect(basisText("**基準日**：2026-12-18")).toBe("2026-12-18");
    expect(basisText("次の基準日は未定")).toBeNull();
    expect(basisOf("12/18", now)).toEqual({ day: new Date(2026, 11, 18), bad: false });
    expect(basisOf("来週", now)).toEqual({ day: now, bad: true });
    expect(basisOf(null, now)).toEqual({ day: now, bad: false });
  });
});

describe("単価表", () => {
  const yen = (who: string, unit: "人日" | "人時" | "人月" = "人月") => rateFor(who, unit, rates);
  it("ランクの単価を使い、個別の単価を先に見る。決まっていなければ標準単価", () => {
    expect(yen("佐藤太郎")).toEqual({ yen: 1_200_000, standard: false }); // A1/B1 の行
    expect(yen("@佐藤さん")?.yen).toBe(1_200_000);
    expect(yen("鈴木")?.yen).toBe(1_400_000);
    expect(yen("田中")?.yen).toBe(800_000);
    for (const who of ["", "高橋", "知らない人"]) expect(yen(who)).toEqual({ yen: 1_000_000, standard: true });
    expect(yen("佐藤、鈴木")).toBeNull();
  });
  it("選べるランクの名前を、書いてある順に1つずつ出す。標準単価は入れない", () => {
    expect(rates.rankNames).toEqual(["A1", "B1", "C"]);
    const more = readSheet({ id: "S", body: "| ランク | 単価 |\n|---|---|\n| 標準 | 5 |\n| ａ１ | 5 |\n| D | 5 |\n| E | 未定 |" });
    expect(buildRates([readSheet({ id: "R", body: SHEET }), more]).rankNames).toEqual(["A1", "B1", "C", "D"]);
    expect(sameRank("ａ１", "A1")).toBe(true);
  });
  it("人日・人時へ換算する。換算の値はページに書ける", () => {
    expect(yen("田中", "人日")?.yen).toBe(40_000);
    expect(yen("田中", "人時")?.yen).toBeCloseTo(40_000 / 7); // 書いていなければ1人日は7時間
    const r = buildRates([readSheet({ id: "R", body: "- 1人月 = 18人日\n- 1人日は 7.5 時間\n\n| ランク | 単価(万円/人日) |\n|---|---|\n| 標準 | 5 |" })]);
    expect([r.monthDays, r.dayHours]).toEqual([18, 7.5]);
    expect(rateFor("", "人月", r)?.yen).toBe(900_000);
  });
  it("題名が「単価表」で終わるページだけを読む。無ければ金額の行に知らせる", () => {
    const page = (id: string, title: string, folder: string | null = null) => ({ id, title, folder, body: SHEET }) as Page;
    expect(ratesOf([page("1", "ランク単価表"), page("2", "単価表の話"), page("3", "単価表", "テンプレート")], "テンプレート").pageIds).toEqual(["1"]);
    const none = readEvm(ROWS, col, now, buildRates([]), now);
    expect(none.flatMap((r) => r.issues.filter((i) => !isHandIssue(i)))).toEqual(["noRate", "noRate", "noRate"]);
    expect(isMoneyIssue("noRate")).toBe(true);
  });
});

describe("推移の記録", () => {
  const table = [HEAD, HEAD.map(() => "---"), ...ROWS].map((r) => `| ${r.join(" | ")} |`);
  const effort = { bac: 60, pv: 40, ev: 32, ac: 36.005 };
  const apply = (lines: string[], end: number, day: number, money = true) => {
    const c = recordChange(lines, end, { day: new Date(2026, 11, day), unit: "人日", effort, money: money ? { bac: 3e6, pv: 2e6, ev: 1e6, ac: 1.5e6 } : null });
    return lines.toSpliced(c.at, c.remove, ...c.insert);
  };
  it("表が無ければ下に作り、次からは日付の順に足す。同じ日は書き直す", () => {
    const end = table.length - 1;
    let lines = apply([...table, "", "後の文"], end, 18);
    expect(lines.slice(end + 1)).toEqual(["", "**推移の記録**", "", expect.stringContaining("| 基準日 | BAC(人日) |"), expect.any(String), "| 2026-12-18 | 60 | 40 | 32 | 36.01 | 3,000,000 | 2,000,000 | 1,000,000 | 1,500,000 |", "", "後の文"]);
    lines = apply(lines, end, 25, false);
    lines = apply(lines, end, 11);
    lines = apply(lines, end, 18, false);
    const rec = lines.filter((l) => l.startsWith("| 2026"));
    expect(rec.map((l) => l.slice(2, 12))).toEqual(["2026-12-11", "2026-12-18", "2026-12-25"]);
    expect(rec[1]).toBe("| 2026-12-18 | 60 | 40 | 32 | 36.01 |  |  |  |  |");
    const cols = recordColumns(splitRow(lines[end + 4]))!;
    const rows = rec.map(splitRow);
    expect(pointsOf(rows, cols, false, now)).toHaveLength(3);
    expect(pointsOf(rows, cols, true, now).map((p) => p.ev)).toEqual([1e6]);
  });
  it("次の工数管理表の下の記録には足さない", () => {
    const second = apply([...table, ""], table.length - 1, 18);
    const lines = [...table, "", ...second];
    expect(recordChange(lines, table.length - 1, { day: now, unit: "人日", effort, money: null }).at).toBe(table.length);
  });
  it("ほかの表を記録とみなさない", () => {
    expect(recordColumns(["基準日", "内容"])).toBeNull();
    expect(recordColumns(["PV", "EV", "AC"])).toBeNull();
  });
});

describe("人時に直す", () => {
  const page = (unit: string) => [`| No | 作業 | 担当 | 開始 | 終了 | 計画工数${unit} | 実績工数${unit} | 進捗 |`, "|---|---|---|---|---|---:|---:|---:|", "| 1 | 設計 | | | | | | |", "| 1.1 | 要件 | 佐藤 | 12/7 | 12/11 | 1,000 | 2.5人日 | 100% |", "| 1.2 | 設計 | 佐藤 | 12/7 | 12/11 | 未定 | | 0% |", "", "**推移の記録**", "", "| 基準日 | BAC(人日) | PV(人日) | EV(人日) | AC(人日) | AC(円) |", "|---|---|---|---|---|---|", "| 2026-12-18 | 10 | 8 | 5 | 6.5 | 390,000 |"];
  const run = (lines: string[], r = rates) => {
    const next = toHours(lines, 0, r);
    return lines.map((l, i) => next.get(i) ?? l);
  };
  it("計画と実績の値と見出しを一緒に直し、指標の割合は変わらない", () => {
    const out = run(page("(人日)"));
    expect(splitRow(out[0]).slice(5, 7)).toEqual(["計画工数(人時)", "実績工数(人時)"]);
    expect(splitRow(out[3]).slice(3)).toEqual(["12/7", "12/11", "7000", "17.5", "100%"]);
    expect(splitRow(out[4])[5]).toBe("未定");
    expect(splitRow(out[8])).toEqual(["基準日", "BAC(人時)", "PV(人時)", "EV(人時)", "AC(人時)", "AC(円)"]);
    expect(splitRow(out[10])).toEqual(["2026-12-18", "70", "56", "35", "45.5", "390,000"]);
    const total = (lines: string[], money: boolean) => totalOf(read(lines.slice(2, 5).map(splitRow), evmColumns(splitRow(lines[0]))!), money);
    expect(metrics(total(out, false)).cpi).toBeCloseTo(metrics(total(page("(人日)"), false)).cpi ?? 0);
    expect(total(out, true).bac).toBeCloseTo(total(page("(人日)"), true).bac);
    expect(toHours(out, 0, rates).size).toBe(0); // 2回押しても掛け直さない
  });
  it("単位の無い見出しは人日とみなして足し、人月は20人日で直す。混ざった表には触らない", () => {
    expect(splitRow(run(page(""))[0])[5]).toBe("計画工数(人時)");
    expect(splitRow(run(page("（人月）"))[0])[5]).toBe("計画工数（人時）");
    expect(splitRow(run(page("（人月）").map((l) => l.replace("1,000", "0.5")))[3])[5]).toBe("70");
    expect(splitRow(run(page("(人月)"))[10])[1]).toBe("10"); // 単位の違う記録はそのまま
    expect(toHours(page("(人日)").map((l) => l.replace("実績工数(人日)", "実績工数(人時)")), 0, rates).size).toBe(0);
  });
});

describe("Copilot の評価", () => {
  const body = ["基準日：2026-12-25", "", "| No | 作業 | 担当 | 開始 | 終了 | 計画工数(人時) | 実績工数(人時) | 進捗 |", "|---|---|---|---|---|---:|---:|---:|", "| 1 | 設計 | 佐藤 | | | | | |", "| 1.1 | 要件 | | 12/7 | 12/11 | 70 | 77 | 100% |", "| 1.2 | 基本設計 | | 12/14 | 12/25 | 140 | 126 | 80% |", "", "**推移の記録**", "", "| 基準日 | BAC(人時) | PV(人時) | EV(人時) | AC(人時) |", "|---|---|---|---|---|", "| 2026-12-18 | 210 | 140 | 100 | 110 |", "", "後の文"].join("\n");
  const sheets = { byTarget: new Map() } as unknown as Timesheets;
  const book = (text = body, basis: Date | null = null) => readBook(text, 0, basis, { id: "p1", title: "案件" }, rates, sheets, now)!;
  const answer = "はい、評価しました。\n\n| 指標 | 評価 | 理由 |\n| --- | --- | --- |\n| 総合 | 黄 | 基本設計が遅れ気味。次に\\|残りを確かめる |\n| **SPI** | 🟡 黄 | 0.87 |\n| CPI | 赤 | 超過 |\n| 備考 | 青 | 無関係 |";

  it("頼む文に、全体と作業の値・推移を入れ、担当の名前と金額は入れない", () => {
    const text = judgePrompt(book(), "来週1人増える");
    expect(text).toContain("基準日：2026-12-25、単位：人時");
    expect(text).toMatch(/\| SPI \| 0\.87 \|/);
    expect(text).toContain("| 基本設計 | 12/14〜12/25 | 140 | 140 | 112 | 126 | 0.80 | 0.89 |");
    expect(text).toContain("| 2026-12-18 | 140 | 100 | 110 |");
    expect(text).toContain("補足：来週1人増える");
    expect(text).not.toContain("佐藤");
    expect(text).not.toContain("円");
  });
  it("選んだ基準日で計算する", () => {
    expect(book(body, new Date(2026, 11, 11)).total.pv).toBe(70);
  });
  it("表・タブ区切り・箇条書きの答えを読み、「緑」は青とみなす", () => {
    const got = readAnswer(answer);
    expect([...got]).toEqual([["all", { level: "黄", reason: "基本設計が遅れ気味。次に|残りを確かめる" }], ["spi", { level: "黄", reason: "0.87" }], ["cpi", { level: "赤", reason: "超過" }]]);
    expect(readAnswer("指標\t評価\t理由\nSPI\t緑\t順調").get("spi")).toEqual({ level: "青", reason: "順調" });
    expect(readAnswer("- **CPI**：赤。工数が超過").get("cpi")).toEqual({ level: "赤", reason: "工数が超過" });
    expect(readAnswer("評価できませんでした。SPI が低いです").size).toBe(0);
  });
  it("頼む文そのものを貼っても、評価とみなさない", () => {
    expect(readAnswer(judgePrompt(book(), "")).size).toBe(0);
  });
  it("表のすぐ下に残し、読み直せて、ほかの行は変えない。入れ替えると1つのまま", () => {
    const one = putJudge(body, 0, book(), readAnswer(answer), true)!;
    expect(body.split("\n").every((l) => one.includes(l))).toBe(true);
    const got = judgedAt(one, 0)!;
    expect(got.day).toEqual(new Date(2026, 11, 25));
    expect(got.items.get("spi")).toEqual({ level: "黄", reason: "0.87", value: 0.87 });
    expect(got.items.get("all")?.reason).toContain("次に|残り");
    expect(isMoved("spi", 0.87, book().total.spi)).toBe(false);
    expect(isMoved("spi", 0.87, 0.9)).toBe(true);
    const next = readAnswer("SPI：青。戻った");
    const swapped = putJudge(one, 0, book(), next, true)!;
    expect(swapped.match(/評価（/g)).toHaveLength(1);
    expect(judgedAt(swapped, 0)?.items.get("spi")?.level).toBe("青");
    const added = putJudge(one, 0, book(), next, false)!;
    expect(added.match(/評価（/g)).toHaveLength(2);
    expect(judgedAt(added, 0)?.items.get("spi")?.level).toBe("青");
    // 下の記録も、評価の表を挟んで読める
    expect(book(one).points).toHaveLength(1);
  });
  it("次の工数管理表の評価は、そちらの物", () => {
    const two = `${body}\n\n${body}`;
    const out = putJudge(two, 1, readBook(two, 1, null, { id: "p1", title: "案件" }, rates, sheets, now)!, readAnswer(answer), true)!;
    expect(judgedAt(out, 0)).toBeNull();
    expect(judgedAt(out, 1)?.items.size).toBe(3);
  });
  it("人日の表を人時に直すと、評価の値も一緒に直る", () => {
    const days = body.replaceAll("人時", "人日");
    const lines = putJudge(days, 0, book(days), readAnswer(`${answer}\n| SV | 赤 | 遅れ |`), true)!.split("\n");
    const next = toHours(lines, 2, rates);
    const got = judgedAt(lines.map((l, i) => next.get(i) ?? l).join("\n"), 0)!;
    expect(got.items.get("sv")?.value).toBe(-196);
    expect(got.items.get("spi")?.value).toBe(0.87);
  });
});

describe("推移の予測", () => {
  const d = (m: number, x: number, y = 2026) => new Date(y, m - 1, x);
  // 12/7（月）から 12/18（金）までの10営業日、1日10人時の計画
  const plan = (...rows: string[][]) => read(rows.map(([name, from, to, bac]) => ["", name, "佐藤", from, to, bac, "", ""]));
  const flat = plan(["実装", "12/7", "12/18", "100"]);
  const at = (day: Date, ev: number, ac: number) => ({ day, pv: 0, ev, ac });
  const run = (rows: EvmRow[], last: Point, money = false) => {
    const f = forecast(rows, last, money);
    if (!f || !("points" in f)) throw new Error(f?.why ?? "予測なし");
    return f;
  };
  it("計画どおりなら計画の終わりに、計画の工数で終わる", () => {
    const f = run(flat, at(d(12, 11), 50, 50));
    expect([f.end, f.late, f.eac]).toEqual([d(12, 18), 0, 100]);
    expect(f.points.at(-1)).toEqual({ day: d(12, 18), pv: 100, ev: 100, ac: 100 });
  });
  it("半分の速さなら、残りにも2倍の営業日がかかり、AC は EAC になる", () => {
    const f = run(flat, at(d(12, 11), 25, 50));
    // 残り7.5日分を半分の速さで15営業日。12/14 から数え、年末年始と祝日は休み
    let [day, n] = [d(12, 11), 0];
    while (n < 15) {
      day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
      if (!isOff(day)) n++;
    }
    expect(f.end).toEqual(day);
    expect(f.eac).toBe(200);
    expect(f.points.at(-1)).toMatchObject({ pv: 100, ev: 100, ac: 200 });
    expect(f.points.every((p, i, all) => !i || (p.ev >= all[i - 1].ev && p.ac >= all[i - 1].ac))).toBe(true);
  });
  it("計画より速ければ早く終わり、線は計画の終わりまで続く", () => {
    const f = run(flat, at(d(12, 9), 60, 30));
    expect(f.end).toEqual(d(12, 11));
    expect(f.late).toBe(-7);
    expect(f.points.at(-1)).toMatchObject({ day: d(12, 18), ev: 100, ac: 50 });
  });
  it("計画に休止の期間があっても、計画どおりなら遅れとみなさない", () => {
    const f = run(plan(["前半", "12/7", "12/8", "20"], ["後半", "12/17", "12/18", "20"]), at(d(12, 15), 20, 20));
    expect(f.end).toEqual(d(12, 18));
  });
  it("計画の終わりを過ぎても、遅れとして先を引く", () => {
    expect(run(flat, at(d(12, 25), 80, 100)).late).toBeGreaterThan(7);
  });
  it("引けない時は訳を返し、終わっていれば何も出さない", () => {
    const why = (rows: EvmRow[], last: Point, money = false) => (forecast(rows, last, money) as { why: string } | null)?.why;
    expect(why(flat, at(d(12, 7), 5, 5))).toContain("10%");
    expect(why(flat, at(d(12, 11), 50, 0))).toContain("実績工数");
    expect(why(plan(["実装", "12/7", "12/18", "100"], ["試験", "", "", "10"]), at(d(12, 11), 50, 50))).toContain("日付");
    expect(why(flat, at(d(12, 1), 50, 50))).toContain("開始より前");
    expect(forecast(flat, at(d(12, 18), 100, 90), false)).toBeNull();
    expect(why(readEvm([["", "実装", "鈴木", "12/7", "12/18", "10", "", ""]], col, now, buildRates([]), now), at(d(12, 11), 5, 5), true)).toContain("単価");
  });
  it("推移の記録は、すぐ上の工数管理表の物とみなす", () => {
    const one = ["| 開始 | 終了 | 計画工数 | 実績工数 | 進捗 |", "|---|---|---|---|---|", "| 12/7 | 12/8 | 1 | | |"];
    const body = [...one, "", "| 基準日 | PV | EV | AC |", "|---|---|---|---|", "", ...one.map((l) => l.replace("| 1 |", "| 2 |")), "", "| 基準日 | PV | EV | AC |"];
    expect(recordedTable(body.join("\n"), 4)).toBe(one.join("\n"));
    expect(recordedTable(body.join("\n"), 11)).toContain("| 2 |");
    expect(recordedTable(body.join("\n"), 0)).toBeNull();
  });
});

describe("過ぎた基準日の進捗", () => {
  const table = (unit: string, rows: string[]) => [`| No | 作業 | 担当 | 開始 | 終了 | 計画工数(${unit}) | 実績工数(${unit}) | 進捗 |`, "|---|---|---|---|---|---|---|---|", ...rows].join("\n");
  const now = table("人時", ["| 1 | 設計 | | | | | | |", "| 1.1 | 要件 | 佐藤 | 12/7 | 12/11 | 70 | 77 | 100% |", "| 1.2 | 追加分 | | 12/7 | 12/11 | 7 | | 40% |", "| 1.3 | 基本設計 | | 12/14 | 12/25 | 140 | 70 | 80% |"]);
  it("名前で結び付け、進捗と手で書いた実績だけをその日の値にする。無い作業は今の値で、知らせる", () => {
    const was = table("人日", ["| 1 | 設計 | | | | | | |", "| 1.1 | 要件 | 鈴木 | 12/1 | 12/2 | 5 | 4 | 50% |", "| 1.2 | 基本設計 | | 12/14 | 12/25 | 20 | | |"]);
    const got = pastRows(evmTables(now), 0, was, rates);
    expect(got.rows[1]).toEqual(["1.1", "要件", "佐藤", "12/7", "12/11", "70", "28", "50%"]); // 人日で書いてあった実績は、今の単位に
    expect(got.rows[2][7]).toBe("40%");
    expect(got.rows[3].slice(5)).toEqual(["140", "", ""]);
    expect([[...got.found], got.missing]).toEqual([[1, 3], ["追加分"]]);
  });
  it("同じ名前の作業がほかの表にもあれば、同じ順番の表を見る", () => {
    const two = `${table("人時", ["| 1 | 要件 | | 12/7 | 12/11 | 1 | | 10% |"])}\n\n${table("人時", ["| 1 | 要件 | | 12/7 | 12/11 | 1 | | 20% |"])}`;
    expect(pastRows(evmTables(two), 1, two, rates).rows[0][7]).toBe("20%");
  });
  it("Copilot に渡す値にも使う", () => {
    const sheets = { byTarget: new Map() } as unknown as Timesheets;
    const book = readBook(now, 0, new Date(2026, 11, 11), { id: "p", title: "" }, rates, sheets, new Date(2026, 11, 25), now.replace("100%", "50%"));
    expect(book?.rows[1].effort.ev).toBe(35);
  });
});
