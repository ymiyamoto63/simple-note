import { describe, expect, it } from "vitest";
import { fileNameFor, parse, serialize } from "../shared/frontmatter";

describe("ページファイル（front matter + Markdown）", () => {
  const page = { id: "01JABCDEF0123456789ABCDEFG", title: "定例 12/18", body: "# 見出し\n\n本文", folder: "議事録", tags: ["定例", "開発"], pinned: true, createdAt: Date.UTC(2026, 11, 18) };
  it("書いて読むと元に戻る", () => {
    const p = parse(serialize(page));
    expect(p).toMatchObject({ id: page.id, title: page.title, body: page.body, folder: "議事録", tags: ["定例", "開発"], pinned: true, created: page.createdAt });
  });
  it("人が手で書いた YAML や front matter なしのファイルも読める", () => {
    expect(parse("---\ntitle: 手書き\ntags: [a, b]\n---\n本文")).toMatchObject({ title: "手書き", tags: ["a", "b"], body: "本文" });
    expect(parse("# ただのメモ")).toMatchObject({ body: "# ただのメモ", tags: [] });
  });
  it("ファイル名に使えない文字を除く", () => {
    expect(fileNameFor("定例 12/18: 議事録?")).toBe("定例 12_18_ 議事録_.md");
    expect(fileNameFor("")).toBe("無題.md");
  });
});
