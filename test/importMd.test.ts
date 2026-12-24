import { describe, expect, it } from "vitest";
import { serialize } from "../shared/frontmatter";
import { okfIndex } from "../shared/okf";
import { type Draft, readText, relink, toDraft } from "../src/features/transfer/domain/importMd";
import { imageName, imageWidth, withWidth } from "../src/note/imageSize";

const file = (path: string, text: string) => ({ path, data: new TextEncoder().encode(text) });
const H = "0123456789abcdef0123456789abcdef";

describe("Markdown の取り込み", () => {
  it("Notion: ファイル名の印と、1行目の題名を外し、フォルダをワークスペースにする", () => {
    expect(toDraft(file(`開発 ${H}/設計書 ${H}.md`, "# 設計書: 会員/管理\n\n本文\n"), "移行")).toMatchObject({ title: "設計書: 会員/管理", body: "本文\n", folder: "移行/開発" });
  });
  it("題名と違う見出しは本文に残す。題名が無ければファイル名", () => {
    expect(toDraft(file("メモ.md", "\ufeff# 背景\r\n本文"), null)).toMatchObject({ title: "メモ", body: "# 背景\n本文", folder: null });
    expect(toDraft(file("メモ.md", "# メモ\n本文"), null)).toMatchObject({ title: "メモ", body: "本文" });
  });
  it("このアプリの書き出しは、題名・場所・作成日・種類が元に戻る。目次は取り込まない", () => {
    const page = { id: "01JABCDEF0123456789ABCDEFG", title: "定例 12/18", body: "---\ntype: 議事録\nstatus: draft\n---\n# 見出し\n本文", folder: "議事録", pinned: false, updatedBy: "宮本", createdAt: Date.UTC(2026, 11, 18), updatedAt: 0 };
    const d = toDraft(file("議事録/定例 12_18.md", serialize(page)), null) as Draft;
    expect(d).toMatchObject({ title: page.title, folder: "議事録", created: page.createdAt, oldId: page.id, body: page.body });
    expect(toDraft(file("a.md", serialize({ ...page, body: "本文" })), null)?.body).toBe("本文");
    expect(toDraft(file("index.md", okfIndex([])), null)).toBeNull();
  });
  it("Shift_JIS も読む", () => {
    expect(readText(new Uint8Array([0x83, 0x81, 0x83, 0x82]))).toBe("メモ");
  });
  it("ファイルどうしのリンクだけを書き換える", () => {
    const seen: string[] = [];
    const to = (t: string) => (seen.push(t), t.endsWith(".md") ? "/p/X" : t.endsWith(".png") ? "/f/Y.png" : null);
    const body = "[次](../%E6%AC%A1%20(2).md#a) ![図](<img/図 1.png>) [外](https://a.example/x.md) [中](#b) [他](x.csv)\n```\n[a](b.md)\n```";
    expect(relink(body, "開発/設計/今.md", to)).toBe("[次](/p/X#a) ![図](/f/Y.png) [外](https://a.example/x.md) [中](#b) [他](x.csv)\n```\n[a](b.md)\n```");
    expect(seen).toEqual(["開発/次 (2).md", "開発/設計/img/図 1.png", "開発/設計/x.csv"]);
  });
});

it("画像の幅は、名前の後ろに書く", () => {
  expect([imageWidth("図|400"), imageWidth("図"), imageWidth("a|b"), imageWidth("図|400x300")]).toEqual([400, null, null, 400]);
  expect([withWidth("図", 240.4), withWidth("図|400", 240), withWidth("図|400", null), imageName("図|400")]).toEqual(["図|240", "図|240", "図", "図"]);
});
