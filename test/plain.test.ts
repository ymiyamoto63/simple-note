import { describe, expect, it } from "vitest";
import { endsInFence } from "../src/note/fence";
import { findHeading, headingsOf } from "../src/note/headings";
import { stripMarks } from "../src/note/plain";
import { parseTasks } from "../src/features/tasks/domain/tasks";
import { formatTable, looksLikeTsv } from "../src/features/tables/domain/table";
import { toCsv } from "../src/features/tables/domain/tableExport";
import { filterRows, parseFilter, parseNum } from "../src/features/tables/domain/tableView";

describe("飾りの記号を外す", () => {
  it("飾りとして働いている記号だけを外す", () => {
    expect(stripMarks("**太字** と *斜体* と ~~消す~~ と `a*b*c` と [リンク](/p/1)")).toBe("太字 と 斜体 と 消す と a*b*c と リンク");
    expect(stripMarks("_斜体_ user_id created_at 3~5日 COUNT(*) 2 * 3 * 4")).toBe("斜体 user_id created_at 3~5日 COUNT(*) 2 * 3 * 4");
    expect(parseNum("**1,200円**")?.value).toBe(1200);
  });

  it("列名の _ を、書き出し・絞り込み・目次で落とさない", () => {
    expect(toCsv([["列名"], ["user_id"]])).toContain("user_id");
    const rows = [{ cells: ["user_id"] }, { cells: ["name"] }];
    expect(filterRows(rows, parseFilter("列名:user_id", ["列名"]))).toEqual([rows[0]]);
    expect(headingsOf("# user_id の決め方")[0].text).toBe("user_id の決め方");
    expect(findHeading("# user_id の決め方", "userid の決め方")).not.toBeNull(); // 以前に作ったリンク
  });
});

describe("コードブロックの範囲", () => {
  it("1行の ```これ``` や、中に書いた短い ``` で取り違えない", () => {
    expect(headingsOf("```npm ci```\n\n# 見出し")).toHaveLength(1);
    expect(parseTasks("```npm ci```\n\n- [ ] やる")).toHaveLength(1);
    expect(headingsOf("````\n```\n# 中\n```\n# まだ中\n````\n# 外").map((h) => h.text)).toEqual(["外"]);
    expect(endsInFence("```js\nx")).toBe(true);
    expect(endsInFence("```js")).toBe(true);
    expect(endsInFence("```js\nx\n```")).toBe(false);
    expect(endsInFence("```npm ci```\n")).toBe(false);
  });
});

describe("表", () => {
  it("字下げだけのタブは表とみなさない", () => {
    expect(looksLikeTsv("func main() {\n\tfmt.Println()\n}")).toBe(false);
    expect(looksLikeTsv("a\tb\nc\td")).toBe(true);
    expect(looksLikeTsv("\t4月\t5月\n売上\t1\t2")).toBe(true);
  });
  it("リストの中の表は、字下げを保って整える", () => {
    expect(formatTable("  | a | b |\n  |---|---|\n  | 長い | x |")).toBe("  | a    | b   |\n  | ---- | --- |\n  | 長い | x   |");
  });
});
