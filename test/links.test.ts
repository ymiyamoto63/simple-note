import { describe, expect, it } from "vitest";
import { findHeading, headingsOf } from "../src/note/headings";
import { renameLinks, withoutFile } from "../src/note/links";

describe("見出しとリンク", () => {
  it("見出しを拾う（コードブロックの中は除く、書式は落とす）", () => {
    const body = "# 概要\n本文\n## **手順** (1)\n```\n# コメント\n```\n### [参考](https://x)\n#### 深い\n";
    expect(headingsOf(body)).toEqual([
      { level: 1, text: "概要", line: 1 },
      { level: 2, text: "手順 (1)", line: 3 },
      { level: 3, text: "参考", line: 7 },
    ]);
    expect(findHeading(body, "手順(1)")?.line).toBe(3);
    expect(findHeading(body, "深い")?.line).toBe(8);
  });
  it("名前を変えたら、表示名が旧名のリンクだけ新しい名前にする", () => {
    const id = "01JABC";
    const body = `[定例(旧)](/p/${id}) と [別名で書いた](/p/${id}) と [定例(旧)](/p/${id}#決定事項) と [定例(旧)](/p/OTHER)`;
    expect(renameLinks(body, id, "定例(旧)", "定例 $1")).toBe(`[定例 $1](/p/${id}) と [別名で書いた](/p/${id}) と [定例 $1](/p/${id}#決定事項) と [定例(旧)](/p/OTHER)`);
  });
});

it("見出しへのリンク（旧名 › 見出し）も新しい名前にする", () => {
  expect(renameLinks("[設計 › 画面](/p/A#x) [設計](/p/A) [設計 › 画面](/p/B#x) [設計メモ](/p/A)", "A", "設計", "設計書")).toBe("[設計書 › 画面](/p/A#x) [設計書](/p/A) [設計 › 画面](/p/B#x) [設計メモ](/p/A)");
});

it("消した添付のリンクと画像を、名前だけの文字にする", () => {
  const f = `${"a".repeat(32)}`;
  expect(withoutFile(`[見積.xlsx](/f/${f}.xlsx) ![図|400](/f/${f}.xlsx) ![](/f/${f}.xlsx) [別](/f/${f}.png)`, `${f}.xlsx`)).toBe(`見積.xlsx（削除した添付） 図（削除した添付） 添付（削除した添付） [別](/f/${f}.png)`);
});
