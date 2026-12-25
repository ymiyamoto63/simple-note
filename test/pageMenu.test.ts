import { describe, expect, it } from "vitest";
import { readOkf } from "../shared/okf";
import { pageKind } from "../src/features/page/domain/pageKind";
import { pageStale, withStale } from "../src/features/review/domain/stale";
import { DEV_TEMPLATES } from "../src/features/templates/domain/devTemplates";
import { FIRST_TEMPLATES } from "../src/features/templates/domain/firstTemplates";

const page = (title: string, body = "", folder: string | null = null) => ({ title, body, folder });

describe("何のページかを見分ける", () => {
  it("種類・題名・見出し・置き場所の順に見る", () => {
    expect(pageKind(page("定例 12/25"))).toBe("minutes");
    expect(pageKind(page("定例 12/25", "", "開発/設計"))).toBe("minutes");
    expect(pageKind(page("受注API 設計書"))).toBe("design");
    expect(pageKind(page("定例の進め方", "---\ntype: 手順書\n---\n"))).toBe("steps");
    expect(pageKind(page("A社", "## 参加者\n- 佐藤", "開発/設計"))).toBe("minutes");
    expect(pageKind(page("受注API", "", "開発/設計"))).toBe("design");
    expect(pageKind(page("メモ", "本文"))).toBeNull();
  });
});

describe("見直す日を決める", () => {
  const at = new Date(2027, 5, 5);
  it("ページ情報が無ければ作り、外すと元に戻る", () => {
    const body = withStale("本文\n", at);
    expect(body).toBe("---\nstale_after: 2027-06-05\n---\n本文\n");
    expect(pageStale(body)?.at).toEqual(at);
    expect(withStale(body, null)).toBe("本文\n");
    expect(withStale("本文\n", null)).toBe("本文\n");
  });
  it("ほかの項目を残して、足す・変える・外す", () => {
    const own = "---\ntype: 設計書\nstatus: draft\n---\n本文";
    const added = withStale(own, at);
    expect(added).toBe("---\ntype: 設計書\nstatus: draft\nstale_after: 2027-06-05\n---\n本文");
    expect(withStale(added, new Date(2028, 0, 1))).toContain("stale_after: 2028-01-01\n---");
    expect(withStale(added, null)).toBe(own);
  });
  it("外した後も、独自の項目はページ情報のまま残る", () => {
    const left = withStale("---\nx-own: a\nstale_after: 2027-06-05\n---\n本文", null);
    expect(readOkf(left)?.entries.map((e) => e.key)).toEqual(["type", "x-own"]);
  });
});

it("最初から出すテンプレートは、どれも中身がある", () => {
  const names = DEV_TEMPLATES.map((t) => t.name);
  expect(FIRST_TEMPLATES.filter((n) => !names.includes(n))).toEqual([]);
});
