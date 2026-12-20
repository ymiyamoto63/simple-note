import { describe, expect, it } from "vitest";
import { formatTable, looksLikeTsv, tsvToMarkdown } from "../src/lib/table";

describe("Excel → Markdown 表", () => {
  it("TSV を GFM の表にし、| と改行を逃がす", () => {
    const md = tsvToMarkdown('名前\t備考\n山田\t"複数\n行"\n佐藤\ta|b\n');
    expect(md.split("\n")).toEqual([
      "| 名前 | 備考       |",
      "| ---- | ---------- |",
      "| 山田 | 複数<br>行 |",
      "| 佐藤 | a\\|b       |",
    ]);
  });
  it("タブのない文章は表にしない", () => {
    expect(looksLikeTsv("ふつうの文章\n2行目")).toBe(false);
    expect(looksLikeTsv("a\tb")).toBe(true);
  });
  it("列幅を全角2文字で揃える", () => {
    expect(formatTable("|a|日本語|\n|-|-|\n|長いセル|x|")).toBe(
      ["| a        | 日本語 |", "| -------- | ------ |", "| 長いセル | x      |"].join("\n"),
    );
  });
});
