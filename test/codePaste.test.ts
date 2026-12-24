import { describe, expect, it } from "vitest";
import { codeLang, fenced } from "../src/editor/codePaste";

describe("貼った文字がコードか", () => {
  it.each([
    ["ログ", "2026-12-24 10:00:01 ERROR db down\n2026-12-24 10:00:02 INFO retry\n    at foo (bar.ts:1:2)", ""],
    ["スタックトレース", "java.lang.NullPointerException: x\n\tat com.example.Foo.bar(Foo.java:12)\n\tat com.example.Main.main(Main.java:3)", ""],
    ["SQL", "select id, name\n  from users\n where id = 1;", "sql"],
    ["SQL 大文字", "SELECT *\nFROM users\nWHERE id = 1", "sql"],
    ["JSON", '{\n  "a": 1,\n  "b": [1, 2]\n}', "json"],
    ["Python", "import os\ndef main():\n    return os.getcwd()", "python"],
    ["C 系", "function a() {\n  // 日本語の注釈。\n  return 1;\n}", ""],
    ["XML", '<?xml version="1.0"?>\n<a>\n  <b>1</b>\n</a>', "xml"],
    ["端末", "$ npm ci\n$ npm test\nok", ""],
    ["include", "#include <stdio.h>\nint main() {\n  return 0;\n}", ""],
  ])("コード: %s", (_, text, lang) => expect(codeLang(text)).toBe(lang));
  it.each([
    ["1行", "SELECT * FROM users;"],
    ["議事録", "日時：2026/12/24 14:00〜15:00\n参加者：佐藤、田中\n議題：見積"],
    ["Markdown", "# 見出し\n\n- 一つ目\n- 二つ目\n\n本文です。"],
    ["Markdown の表", "| a | b |\n| --- | --- |\n| 1 | {x} |"],
    ["チェックリスト", "- [ ] foo();\n- [ ] bar();"],
    ["囲んであるコード", "```\na();\nb();\n```"],
    ["英語の文章", "From the beginning, we had a plan.\nUpdate the document and return it.\nSelect one from the list."],
    ["時刻の並び", "10:00 受付\n10:30 開始\n12:00 終了"],
    ["住所録", "佐藤 03-1234-5678\n鈴木 03-1234-0000"],
    ["説明の中に少しコード", "次の関数を直す。\n入力の検査が無いのが原因。\nfoo();\n直したら知らせる。"],
  ])("文章: %s", (_, text) => expect(codeLang(text)).toBeNull());
  it("VS Code は言語が分かる。Markdown のファイルからなら文章のまま", () => {
    const vs = (mode: string) => ({ vscode: JSON.stringify({ version: 1, mode }) });
    expect(codeLang("a\nb", vs("typescriptreact"))).toBe("tsx");
    expect(codeLang("a\nb", vs("go"))).toBe("go");
    expect(codeLang("# a\nb", vs("markdown"))).toBeNull();
    expect(codeLang("メモ\n続き", vs("plaintext"))).toBeNull();
  });
  it("HTML が付いている時: エディタのコピーはコード、Excel や Web の文章は違う", () => {
    const text = "a = 1\nb = 2";
    expect(codeLang(text, { html: '<meta charset="utf-8"><div style="color:#ccc;font-family:Consolas, monospace;white-space:pre;"><div>a = 1</div></div>' })).toBe("");
    expect(codeLang("a();\nb();", { html: "<table><tr><td>a();</td></tr></table>" })).toBeNull();
    expect(codeLang("a();\nb();", { html: "<p>a();</p><p>b();</p>" })).toBeNull();
  });
  it("中に ``` があれば長い記号で包む", () => {
    expect(fenced("\na\r\n```\nb\n", "md")).toBe("````md\na\n```\nb\n````");
  });
});
