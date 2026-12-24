import { describe, expect, it } from "vitest";
import { dirFor, fileNameFor, normalizeWorkspace, parse, serialize } from "../shared/frontmatter";

describe("ページファイル（front matter + Markdown）", () => {
  const page = { id: "01JABCDEF0123456789ABCDEFG", title: "定例 12/18", body: "# 見出し\n\n本文", folder: "議事録/定例", pinned: true, updatedBy: "宮本", createdAt: Date.UTC(2026, 11, 18), updatedAt: Date.UTC(2026, 11, 24) };
  it("書いて読むと元に戻る", () => {
    const p = parse(serialize(page));
    expect(p).toMatchObject({ id: page.id, title: page.title, body: page.body, folder: "議事録/定例", pinned: true, created: page.createdAt });
  });
  it("人が手で書いた YAML や front matter なしのファイルも読める", () => {
    // タグは廃止。昔のファイルに残っていても読み飛ばす
    const old = parse("---\ntitle: 手書き\ntags: [a, b]\nfolder: 開発 / 設計\n---\n本文");
    expect(old).toMatchObject({ title: "手書き", folder: "開発/設計", body: "本文" });
    expect(old).not.toHaveProperty("tags");
    expect(parse("# ただのメモ")).toMatchObject({ body: "# ただのメモ", folder: null });
  });
  it("書き出しにタグを含めない", () => {
    expect(serialize(page)).not.toContain("tags");
  });
  it("ワークスペース名を整え、入れ子をフォルダの入れ子にする", () => {
    expect(normalizeWorkspace(" 開発 / / 設計 ")).toBe("開発/設計");
    expect(normalizeWorkspace(" / ")).toBeNull();
    expect(normalizeWorkspace("")).toBeNull();
    expect(dirFor("開発/設計: API")).toBe("開発/設計_ API/");
    expect(dirFor(null)).toBe("");
  });
  it("ファイル名に使えない文字を除く", () => {
    expect(fileNameFor("定例 12/18: 議事録?")).toBe("定例 12_18_ 議事録_.md");
    expect(fileNameFor("")).toBe("無題.md");
  });
});
