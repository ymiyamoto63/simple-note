import { describe, expect, it } from "vitest";
import { aggregate, aggregateAcross, columnInfo, filterRows, formatNum, parseFilter, parseNum, sortRows } from "../src/lib/tableView";

const header = ["品目", "担当", "金額", "状態"];
const rows = [
  ["りんご", "佐藤", "¥1,200", "完了"],
  ["みかん", "鈴木", "¥300", "未着手"],
  ["**ぶどう**", "佐藤", "¥12,000", ""],
  ["バナナ", "田中", "", "完了"],
  ["メロン", "鈴木", "▲500", "対応中"],
].map((cells) => ({ cells }));

describe("表のソート・絞り込み・集計（表示だけ）", () => {
  it("いろいろな書き方の数を読む", () => {
    expect(parseNum("1,234")?.value).toBe(1234);
    expect(parseNum("１２３")?.value).toBe(123);
    expect(parseNum("¥1,200")).toMatchObject({ value: 1200, prefix: "¥" });
    expect(parseNum("1200円")).toMatchObject({ value: 1200, suffix: "円" });
    expect(parseNum("12.5%")).toMatchObject({ value: 12.5, suffix: "%", decimals: 1 });
    expect(parseNum("▲500")?.value).toBe(-500);
    expect(parseNum("-3")?.value).toBe(-3);
    expect(parseNum("2026-12-18")).toBeNull();
    expect(parseNum("v2")).toBeNull();
  });
  it("数の列は数で並べ、空は最後", () => {
    const info = columnInfo(rows.map((r) => r.cells), 2);
    expect(info.numeric).toBe(true);
    expect(sortRows(rows, 2, 1, true).map((r) => r.cells[0])).toEqual(["メロン", "みかん", "りんご", "**ぶどう**", "バナナ"]);
    expect(sortRows(rows, 2, -1, true).map((r) => r.cells[0])).toEqual(["**ぶどう**", "りんご", "みかん", "メロン", "バナナ"]);
    expect(columnInfo(rows.map((r) => r.cells), 1).numeric).toBe(false);
  });
  it("絞り込み: 語・列指定・比較・除外", () => {
    const f = (q: string) => filterRows(rows, parseFilter(q, header)).map((r) => r.cells[0]);
    expect(f("佐藤")).toEqual(["りんご", "**ぶどう**"]);
    expect(f("担当:鈴木 -完了")).toEqual(["みかん", "メロン"]);
    expect(f("金額>1000")).toEqual(["りんご", "**ぶどう**"]);
    expect(f("金>=300 状態=完了")).toEqual(["りんご"]);
    expect(f("ぶどう")).toEqual(["**ぶどう**"]);
    expect(f("")).toHaveLength(5);
  });
  it("列方向の集計は見えている行だけで、単位を引き継ぐ", () => {
    const cells = rows.map((r) => r.cells);
    const info = columnInfo(cells, 2);
    expect(aggregate(cells, 2, "sum")).toBe(13000);
    expect(formatNum(aggregate(cells, 2, "sum")!, info, "sum")).toBe("¥13,000");
    expect(aggregate(cells, 2, "count")).toBe(4);
    expect(aggregate(cells, 2, "avg")).toBe(3250);
    expect(aggregate(cells, 2, "median")).toBe(750);
    expect(aggregate(cells, 2, "min")).toBe(-500);
    const shown = filterRows(rows, parseFilter("担当:佐藤", header)).map((r) => r.cells);
    expect(aggregate(shown, 2, "sum")).toBe(13200);
  });
  it("行方向の集計は数値列だけを使い、異なる単位は混ぜて表示しない", () => {
    const row = ["りんご", "佐藤", "¥1,200", "12.5%"];
    const result = aggregateAcross(row, [2, 3], "sum");
    expect(result.value).toBe(1212.5);
    expect(result.info).toMatchObject({ prefix: "", suffix: "", decimals: 1 });
    expect(aggregateAcross(row, [2, 3], "count").value).toBe(2);
    expect(aggregateAcross(["1", "3", "5", "7"], [0, 1, 2, 3], "median").value).toBe(4);
    expect(aggregateAcross(["1", "3", "5"], [0, 1, 2], "stddev").value).toBeCloseTo(Math.sqrt(8 / 3));
  });
});
