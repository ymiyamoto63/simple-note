import { describe, expect, it } from "vitest";
import type { Page } from "../shared/types";
import { evmColumns, readEvm, totalOf } from "../src/features/evm/domain/evm";
import { buildRates, readSheet as readRates } from "../src/features/evm/domain/rates";
import { evmTables, loggedRows, matcher, newSheetBody, parseHours, parseProgress, payOf, readSheet, relabel, setHours, setProgress, sheetOwner, timesheetsOf, weekOf, workItems } from "../src/features/evm/domain/timesheet";

const now = new Date(2026, 11, 25);
const d = (day: number, month = 12) => new Date(2026, month - 1, day);
const BOOK = `| No | 作業 | 担当 | 開始 | 終了 | 計画工数(人日) | 実績工数(人日) | 進捗 |
| --- | --- | --- | --- | --- | ---: | ---: | ---: |
| 1 | 設計 | | | | | | |
| 1.1 | 要件定義 | 佐藤 | 12/7 | 12/11 | 10 | 11 | 100% |
| 1.2 | レビュー | 鈴木 | 12/14 | 12/25 | 20 | | 80% |
| 2 | 開発 | | | | | | |
| 2.1 | レビュー | 田中 | 12/21 | 1/15 | 30 | 7 | 20% |
| 2.2 | 打合せ | | | | | | |`;
const target = { id: "B1", title: "工数 [A|B]" };
const items = workItems(evmTables(BOOK));
const find = matcher(items);
const same = (label: string) => (e: { label: string; no: string }) => find(e)?.label === label;
const put = (body: string, week: Date, i: number, hours: number | null) => setHours(body, week, target, items[i], same(items[i].label), hours, now);
const sheet = (body: string, who = "佐藤", id = "S1", createdAt = 1) => ({ id, title: `実績表：${who}`, body, createdAt, folder: "実績表" }) as Page;
const read = (body: string) => readSheet(sheet(body), now)!;
const rowsOf = (body: string) => body.split("\n").filter((l) => l.startsWith("| 20"));

describe("実績表", () => {
  it("作業は、下をまとめる行を除いて並べる。同じ名前には上の段の名前を付ける", () => {
    expect(items.map((t) => [t.row, t.no, t.label])).toEqual([[1, "1.1", "要件定義"], [2, "1.2", "設計 › レビュー"], [4, "2.1", "開発 › レビュー"], [5, "2.2", "打合せ"]]);
    expect(evmTables("```\n" + BOOK + "\n```")).toEqual([]);
  });

  it("担当が空の作業は、まとめの行の担当の物になる", () => {
    const body = "| No | 作業 | 担当 | 開始 | 終了 | 計画工数 | 実績工数 | 進捗 |\n|---|---|---|---|---|---|---|---|\n| 1 | 設計 | 佐藤 | | | | | |\n| 1.1 | A | | 12/1 | 12/2 | 3 | | |\n| 1.2 | B | 鈴木 | 12/1 | 12/2 | 3 | | |";
    expect(workItems(evmTables(body)).map((t) => t.who)).toEqual(["佐藤", "鈴木"]);
  });
  it("新しい週を上に足し、同じ週の同じ作業は書き直し、空にすると消す", () => {
    let body = put(newSheetBody(), d(14), 0, 12);
    body = put(body, d(21), 1, 7.5);
    body = put(body, d(14), 2, 3);
    body = put(body, d(14), 0, 14);
    expect(rowsOf(body)).toEqual([
      "| 2026-12-21 | [工数 A\\|B](/p/B1) | 1.2 | 設計 › レビュー | 7.5 |",
      "| 2026-12-14 | [工数 A\\|B](/p/B1) | 1.1 | 要件定義 | 14 |",
      "| 2026-12-14 | [工数 A\\|B](/p/B1) | 2.1 | 開発 › レビュー | 3 |",
    ]);
    expect(read(body)).toMatchObject({ who: "佐藤", bad: 0, entries: [{ target: "B1", no: "1.2", label: "設計 › レビュー", hours: 7.5, week: d(21) }, {}, {}] });
    expect(rowsOf(put(body, d(14), 0, null))).toHaveLength(2);
    // 表を消してしまっていても、下に作り直す
    expect(rowsOf(put("メモ", d(14), 0, 1))).toHaveLength(1);
    expect(put("メモ", d(14), 0, null)).toBe("メモ");
  });

  it("手で足した列や、ほかの行・文は変えない", () => {
    const body = "前の文\n\n| 週 | 工数管理表 | No | 作業 | 時間 | メモ |\n|---|---|---|---|---|---|\n| 12/16 | [x](/p/B1) | 1.1 | 要件定義 | 8h | 残業 |\n| 12/16 | [x](/p/ZZ) | 1.1 | 要件定義 | 1 | |\n\n後の文";
    const next = put(body, d(14), 0, 9);
    expect(next).toContain("| 2026-12-14 | [工数 A\\|B](/p/B1) | 1.1 | 要件定義 | 9 | 残業 |");
    expect(next.split("\n").toSpliced(4, 1)).toEqual(body.split("\n").toSpliced(4, 1));
  });

  it("名前で作業に付け、番号がずれても変わらない。決められなければ行き先なし", () => {
    expect(find({ no: "9", label: "要件 定義" })?.no).toBe("1.1");
    expect(find({ no: "1.1", label: "要求定義" })).toBeNull(); // 番号だけでは付けない
    expect(find({ no: "2.1", label: "レビュー" })?.no).toBe("2.1");
    expect(find({ no: "3.1", label: "レビュー" })).toBeNull();
    expect(find({ no: "9", label: "開発 › レビュー" })?.no).toBe("2.1");
  });

  it("名前の変わった行を付け直す", () => {
    const body = put(put(newSheetBody(), d(14), 0, 12), d(21), 0, 5);
    const next = relabel(body, "B1", { no: "1.1", label: "要件定義" }, { no: "1.3", label: "要求|定義" }, now);
    expect(read(next).entries.map((e) => [e.no, e.label, e.hours])).toEqual([["1.3", "要求|定義", 5], ["1.3", "要求|定義", 12]]);
    expect(relabel(body, "ほか", { no: "1.1", label: "要件定義" }, items[1], now)).toBe(body);
  });

  it("読めない行を数え、黙って落とさない", () => {
    const bad = put(newSheetBody(), d(14), 0, 12).replace("| 12 |", "| たくさん |");
    expect(read(bad)).toMatchObject({ bad: 1, entries: [] });
    expect(["", " 7.5 ", "８", "3時間", "-1", "200", "x"].map(parseHours)).toEqual([null, 7.5, 8, 3, undefined, undefined, undefined]);
  });

  it("題名からだれの物かを読む。複製とテンプレートは数えない", () => {
    expect(["実績表：佐藤 太郎", "実績表: 鈴木", "実績表：佐藤 のコピー", "実績表", "先月の実績表：佐藤"].map(sheetOwner)).toEqual(["佐藤 太郎", "鈴木", null, null, null]);
    const body = put(newSheetBody(), d(14), 0, 12);
    const pages = [sheet(body, "鈴木", "S2", 2), sheet(body), { ...sheet(body, "田中", "S3"), folder: "テンプレート" }];
    const all = timesheetsOf(pages, "テンプレート");
    expect(all.sheets.map((s) => s.who)).toEqual(["佐藤", "鈴木"]);
    expect(all.byTarget.get("B1")).toHaveLength(2);
    expect(timesheetsOf([...pages], "テンプレート")).toBe(all);
  });

  it("週は月曜から", () => {
    expect([d(21), d(25), d(27), d(28)].map((x) => weekOf(x).getDate())).toEqual([21, 21, 21, 28]);
  });
});

describe("工数管理表に集めた実績", () => {
  // 単価は架空の値
  const rates = buildRates([readRates({ id: "R", body: "1人月：20人日\n\n| ランク | 単価 |\n|---|---|\n| 標準単価 | 1,400,000 |\n| A | 2,800,000 |\n\n| 名前 | ランク |\n|---|---|\n| 佐藤 | A |\n| 鈴木 | A |" })]);
  const [table] = evmTables(BOOK);
  const evm = (entries: [who: string, week: number, item: number, hours: number][], basis = now) => {
    const pages = [...new Set(entries.map((e) => e[0]))].map((who, i) => sheet(entries.filter((e) => e[0] === who).reduce((b, [, week, item, hours]) => put(b, d(week), item, hours), newSheetBody()), who, `S${i}`, i));
    const { rows, lost } = loggedRows(items, timesheetsOf(pages).byTarget.get("B1") ?? [], 0, basis);
    return { rows: readEvm(table.rows, evmColumns(BOOK.split("\n")[0].split("|").slice(1, -1))!, basis, rates, now, rows), lost };
  };

  it("全員の時間を足して、1人日7時間で直す。金額は入れた人の単価で計算する", () => {
    const { rows } = evm([["佐藤", 14, 1, 14], ["田中", 14, 1, 7], ["田中", 21, 1, 7]]);
    expect(rows[2].effort.ac).toBe(4);
    expect(rows[2].logged).toEqual([{ who: "佐藤", hours: 14 }, { who: "田中", hours: 14 }]);
    // 1日あたり 佐藤 14万（A）、田中 7万（標準）。計画は担当の鈴木（A）
    expect(rows[2].money).toMatchObject({ bac: 2_800_000, ac: 2 * 140_000 + 2 * 70_000 });
    expect(rows[2].issues).toEqual(["standard"]);
    expect(rows[0].effort.ac).toBe(15); // まとめる行は、手で書いた 11 と足す
  });

  it("実績表の行ごとの金額は、時間 × その人の単価", () => {
    // 1時間あたり 佐藤 2万（A）、田中 1万（標準）
    const body = `${put(put(newSheetBody(), d(14), 0, 12), d(21), 1, 3.5)}\n| いつか | | | 打合せ | 3 |`;
    const source = body.slice(body.indexOf("| 週"));
    expect(payOf(source, "佐藤", rates, now)).toEqual({ yen: 20_000, standard: false, rows: new Map([[0, 70_000], [1, 240_000]]) });
    expect(payOf(source, "田中", rates, now)).toMatchObject({ yen: 10_000, standard: true, rows: new Map([[0, 35_000], [1, 120_000]]) });
    expect(payOf(source, "佐藤", buildRates([]), now)).toEqual({ yen: null, standard: false, rows: new Map() });
    expect(payOf(BOOK, "佐藤", rates, now)).toBeNull();
  });

  it("入力のある作業は実績表を使って知らせ、無い作業は手で書いた値を使う", () => {
    const { rows } = evm([["田中", 21, 2, 21]]);
    expect(rows[4]).toMatchObject({ effort: { ac: 3 } });
    expect(rows[4].issues).toContain("handActual");
    expect(rows[1]).toMatchObject({ effort: { ac: 11 }, logged: null, issues: ["handUsed"] });
    expect(totalOf(rows, false).ac).toBe(14);
  });

  it("予定に無い作業に入れた時間も数え、基準日より後の週は数えない", () => {
    const { rows } = evm([["佐藤", 14, 3, 7], ["佐藤", 21, 3, 7]], d(18));
    expect(rows[5]).toMatchObject({ kind: "task", effort: { bac: 0, ac: 1 } });
    expect(rows[5].issues).toContain("noPlan");
  });
});

describe("進捗を実績の入力から直す", () => {
  const cellOf = (body: string | null, label: string) => workItems(evmTables(body ?? "")).find((t) => t.label === label)?.progress;
  it("その作業の進捗だけを変え、同じ名前は上の段と番号で見分ける", () => {
    const next = setProgress(BOOK, { no: "2.1", label: "開発 › レビュー" }, 45);
    expect(next?.split("\n").filter((l, i) => l !== BOOK.split("\n")[i])).toEqual(["| 2.1 | レビュー | 田中 | 12/21 | 1/15 | 30 | 7 | 45% |"]);
    expect(cellOf(setProgress(BOOK, { no: "1.1", label: "要件定義" }, null), "要件定義")).toBe("");
    expect(setProgress(BOOK, { no: "1.1", label: "消した作業" }, 10)).toBeNull();
  });
  it("% の無い表には付けず、引用の中の表も直せる", () => {
    const quoted = BOOK.replaceAll("%", "").replace(/^/gm, "> ");
    const next = setProgress(`前\n${quoted}`, { no: "1.1", label: "要件定義" }, 50);
    expect(next).toContain("> | 1.1 | 要件定義 | 佐藤 | 12/7 | 12/11 | 10 | 11 | 50 ");
  });
  it("読めるのは 0〜100", () => {
    expect(["", "40", "４０％", "100%", "101", "-1", "3h", "あ"].map(parseProgress)).toEqual([null, 40, 40, 100, undefined, undefined, undefined, undefined]);
  });
});
