import { describe, expect, it } from "vitest";
import { pageKind } from "../src/features/page/domain/pageKind";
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

it("最初から出すテンプレートは、どれも中身がある", () => {
  const names = DEV_TEMPLATES.map((t) => t.name);
  expect(FIRST_TEMPLATES.filter((n) => !names.includes(n))).toEqual([]);
});
