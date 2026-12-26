import { describe, expect, it } from "vitest";
import type { Page } from "../shared/types";
import { groupUpdates } from "../src/features/home/domain/updates";
import { follow } from "../src/features/workspace/domain/autoOpen";
import { shortTitles } from "../src/features/workspace/domain/shortTitle";
import { blankMarkup, snippetOf } from "../src/note/find";

describe("検索結果の抜き書き", () => {
  const cut = (body: string, word: string) => {
    const text = blankMarkup(body);
    const s = snippetOf(text, text.indexOf(word), word.length);
    expect(s.snippet.slice(s.matchStart, s.matchEnd)).toBe(word);
    return s.snippet;
  };
  it("行頭の記号と飾りを外し、行の変わり目は全角の空白にする", () => {
    expect(cut("- 性能\n\n## 未決\n- 移行範囲\n\n## やること\n- [x] @佐藤 **定義**を更新\n1. `次`", "移行範囲")).toBe("性能　未決　移行範囲　やること　@佐藤 定義を更新　次");
    expect(cut("| 番号 | 機能 |\n|---|---|\n| 1 | 検索 |", "検索")).toBe("…1 検索 ");
    expect(cut("```ts\nconst a = b || c;\n```\n終わり", "const")).toBe("const a = b || c;　終わり");
  });
  it("リンクは文字だけを出し、リンクの文字の中で見つかっても括弧を残さない", () => {
    expect(cut("詳しくは[基本設計書](/p/abc)と[表](/p/x)を見る", "設計")).toBe("詳しくは基本設計書 と表 を見る");
  });
  it("行の途中の記号は、行頭の記号と間違えない", () => {
    const body = `${"あ".repeat(40)}\n2026 - 12 a[0] #1 の件`;
    expect(cut(body, "の件")).toContain("6 - 12 a[0] #1 の件");
    expect(cut(`${"い".repeat(30)}- 項目`, "項目")).toContain("- 項目");
  });
});

describe("左メニューの自動で開く所", () => {
  const set = (...x: string[]) => new Set(x);
  it("ほかのページへ移ると、自動で開いた所だけを閉じる", () => {
    const one = follow({ open: set("共通"), auto: set() }, ["案件A", "案件A/設計"], false);
    expect([...one.open]).toEqual(["共通", "案件A", "案件A/設計"]);
    const two = follow(one, ["案件A", "案件A/議事録"], false);
    expect([...two.open]).toEqual(["共通", "案件A", "案件A/議事録"]);
    expect([...follow(two, ["共通"], false).open]).toEqual(["共通"]);
  });
  it("左メニューで押した時は閉じず、次に移った時に閉じる", () => {
    const one = follow({ open: set("案件A", "共通"), auto: set("案件A") }, ["共通"], true);
    expect([...one.open]).toEqual(["案件A", "共通"]);
    expect([...follow(one, ["共通"], false).open]).toEqual(["共通"]);
  });
});

describe("左メニューの短い題名", () => {
  const names = (...list: [string, string | null][]) => [...shortTitles(list.map(([title, folder], i) => ({ id: String(i), title, folder }))).values()];
  it("ワークスペースの名前（上の段も）と区切りで始まる時だけ省く", () => {
    expect(names(["受発注 工数管理表", "受発注/管理"], ["受発注：手順", "受発注"], ["開発環境", "開発"], ["受発注", "受発注"], ["受発注 ", "受発注"], ["受発注 メモ", null])).toEqual(["工数管理表", "手順", "開発環境", "受発注", "受発注 ", "受発注 メモ"]);
  });
  it("省くと同じ名前になる物は、省かない", () => {
    expect(names(["受発注 設計", "受発注"], ["設計", "受発注"])).toEqual(["受発注 設計", "設計"]);
  });
});

describe("ホームの最近更新", () => {
  const at = (day: number, h: number) => new Date(2026, 11, day, h).getTime();
  const page = (id: string, folder: string | null, updatedAt: number): Page => ({ id, title: id, body: "", folder, pinned: false, etag: "1", updatedBy: "佐藤", createdAt: 1, updatedAt });
  it("同じ日に同じ所で4ページ以上あれば1行にまとめ、一番新しい所に置く", () => {
    const pages = [page("a1", "調査", at(26, 9)), page("x", "設計", at(26, 8)), page("a2", "調査", at(26, 7)), page("a3", "調査", at(26, 6)), page("a4", "調査", at(26, 5)), page("a5", "調査", at(25, 9)), page("n", null, at(25, 8))];
    const rows = groupUpdates(pages, 30).map((u) => (u.kind === "page" ? u.page.id : `${u.folder}:${u.pages.length}`));
    expect(rows).toEqual(["調査:4", "x", "a5", "n"]);
    expect(groupUpdates(pages, 2)).toHaveLength(2);
  });
  it("未分類はまとめない", () => {
    expect(groupUpdates([1, 2, 3, 4, 5].map((n) => page(String(n), null, at(26, n))), 30)).toHaveLength(5);
  });
});
