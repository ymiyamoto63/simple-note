import { describe, expect, it } from "vitest";
import { cellToText, editTable, formatTable, looksLikeTsv, setCell, splitRow, tsvToMarkdown } from "../src/features/tables/domain/table";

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

describe("表のその場の編集", () => {
  const t = "| 品 | 数 |\n| --- | --: |\n| りんご | 1 |\n| a\\|b | 2 |";
  it("1つのセルだけを書き換え、| と改行を逃がす", () => {
    expect(setCell("| りんご | 1 |", 1, "20")).toBe("| りんご | 20 |");
    expect(setCell("| りんご | 1 |", 0, "柿")).toBe("| 柿     | 1 |");
    expect(setCell("| a\\|b | 2 |", 1, "x|y\nz")).toBe("| a\\|b | x\\|y<br>z |");
    expect(cellToText("x\\|y<br>z")).toBe("x|y\nz");
    expect(setCell("a | b", 0, "c")).toBe(" c | b");
    expect(splitRow(setCell("| a |", 2, "c"))).toEqual(["a", "", "c"]);
    expect(splitRow(setCell("| | |", 1, "x"))).toEqual(["", "x"]);
  });
  it("行の追加と削除は、ほかの行に触らない。見出しは消せない", () => {
    expect(editTable(t, { kind: "insertRow", row: 1 }).split("\n")).toEqual(["| 品 | 数 |", "| --- | --: |", "|  |  |", "| りんご | 1 |", "| a\\|b | 2 |"]);
    expect(editTable(t, { kind: "insertRow", row: 99 }).split("\n").at(-1)).toBe("|  |  |");
    expect(editTable(t, { kind: "deleteRow", row: 2 })).toBe("| 品 | 数 |\n| --- | --: |\n| りんご | 1 |");
    expect(editTable(t, { kind: "deleteRow", row: 0 })).toBe(t);
  });
  it("列の追加と削除は、寄せ方を保つ。最後の1列は消せない", () => {
    const wide = editTable(t, { kind: "insertCol", col: 1 }).split("\n");
    expect(splitRow(wide[0])).toEqual(["品", "", "数"]);
    expect(splitRow(wide[1])[2]).toMatch(/^-+:$/);
    expect(splitRow(wide[3])).toEqual(["a\\|b", "", "2"]);
    const one = editTable(t, { kind: "deleteCol", col: 0 });
    expect(one.split("\n").map((l) => splitRow(l)[0])).toEqual(["数", expect.stringMatching(/^-+:$/), "1", "2"]);
    expect(editTable(one, { kind: "deleteCol", col: 0 })).toBe(one);
  });
  it("Excel の範囲は、足りない行と列を足して入れる", () => {
    const kept = editTable(t, { kind: "paste", row: 1, col: 0, cells: [["8", "9"]], skip: 1 }).split("\n").map(splitRow);
    expect(kept[2]).toEqual(["8", splitRow(t.split("\n")[2])[1]]); // 手で書かせない列は飛ばす
    const out = editTable(t, { kind: "paste", row: 2, col: 1, cells: [["5", "x"], ["6", "y"]] }).split("\n").map(splitRow);
    expect(out[0]).toEqual(["品", "数", ""]);
    expect(out.slice(3)).toEqual([["a\\|b", "5", "x"], ["", "6", "y"]]);
  });
});
