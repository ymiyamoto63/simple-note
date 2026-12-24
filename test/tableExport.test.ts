import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { toCsv, toXlsx } from "../src/features/tables/domain/tableExport";

const rows = [
  ["品目", "金額", "メモ"],
  ["**りんご**", "¥1,200", 'a,"b"'],
  ["[みかん](/p/x)", "300", "1行目<br>2行目"],
];

describe("表の書き出し", () => {
  it("CSV: BOM 付き、書式を落とし、必要な所だけ引用符", () => {
    expect(toCsv(rows)).toBe('\uFEFF品目,金額,メモ\r\nりんご,"¥1,200","a,""b"""\r\nみかん,300,"1行目\n2行目"\r\n');
  });
  it("Excel: 数は数値セル、見出しは太字、オートフィルター付き", () => {
    const files = unzipSync(toXlsx(rows, "売上"));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain('<c r="B2"><v>1200</v></c>');
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">品目</t></is></c>');
    expect(sheet).toContain('<autoFilter ref="A1:C3"/>');
    expect(strFromU8(files["xl/workbook.xml"])).toContain('name="売上"');
    expect(Object.keys(files)).toContain("[Content_Types].xml");
  });
});
