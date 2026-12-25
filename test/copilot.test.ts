// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { COPILOT_URL, DEFAULT_PROMPTS, defaultPromptPage, fillPrompt, parseCopilotUrl, parsePrompts } from "../src/features/copilot/domain/prompts";
import { htmlToMarkdown, looksLikeRichHtml } from "../src/editor/htmlToMarkdown";

describe("Copilot プロンプト", () => {
  it("既定のページを読み戻すと既定の項目になる", () => {
    expect(parsePrompts(defaultPromptPage())).toEqual(DEFAULT_PROMPTS);
    expect(parseCopilotUrl(defaultPromptPage())).toBe(COPILOT_URL);
  });
  it("URL は見出しより前の行だけ読む", () => {
    expect(parseCopilotUrl("URL： <https://example.com/agent?x=1>\n## a\nb")).toBe("https://example.com/agent?x=1");
    expect(parseCopilotUrl("説明\n## a\nURL: https://example.com/")).toBe(null);
  });
  it("## ごとに区切り、コードブロック内の ## は見出しにしない", () => {
    const body = "説明\n\n## 要約\n\n3行で\n{選択}\n\n## コード\n\n```\n## これは本文\n```\n\n## 空\n";
    expect(parsePrompts(body)).toEqual([
      { label: "要約", template: "3行で\n{選択}" },
      { label: "コード", template: "```\n## これは本文\n```" },
    ]);
  });
  it("長い囲みの中にある短い囲みでは、コードブロックを閉じない", () => {
    const template = "````\n```\n## これも本文\n```\n## まだ本文\n````";
    expect(parsePrompts(`## 図\n\n${template}\n`)).toEqual([{ label: "図", template }]);
    const odd = "````\n```\n## 本文\n````";
    expect(parsePrompts(`## 甲\n\n${odd}\n\n## 乙\n\n文\n`)).toEqual([{ label: "甲", template: odd }, { label: "乙", template: "文" }]);
  });
  it("{選択}{タイトル} を差し込み、{選択} が無ければ末尾に付ける", () => {
    expect(fillPrompt("「{タイトル}」の {選択}", { selection: "本文", title: "議事録" })).toBe("「議事録」の 本文");
    expect(fillPrompt("要約して", { selection: "本文", title: "" })).toBe('要約して\n\n"""\n本文\n"""');
  });
});

describe("貼り付けた HTML → Markdown", () => {
  it("Copilot の回答の典型（見出し・強調・入れ子リスト・コード）", () => {
    const html = `<h3>要点</h3><p>これは<strong>大事</strong>です。<a href="https://example.com/a b">資料</a></p>
      <ul><li>一つ目<ul><li>子</li></ul></li><li><p>二つ目</p></li></ul>
      <ol start="3"><li>三</li><li>四</li></ol>
      <pre><code class="language-mermaid">graph TD
A--&gt;B
</code></pre>`;
    expect(htmlToMarkdown(html)).toBe(
      [
        "### 要点",
        "",
        "これは**大事**です。[資料](https://example.com/a%20b)",
        "",
        "- 一つ目",
        "  - 子",
        "- 二つ目",
        "",
        "3. 三",
        "4. 四",
        "",
        "```mermaid",
        "graph TD",
        "A-->B",
        "```",
      ].join("\n"),
    );
  });
  it("表・引用・チェックリスト", () => {
    const html = `<table><thead><tr><th>名前</th><th>期限</th></tr></thead><tbody><tr><td>山田</td><td>a|b</td></tr></tbody></table>
      <blockquote><p>引用</p></blockquote><ul><li><input type="checkbox" checked>済み</li><li><input type="checkbox">未</li></ul>`;
    expect(htmlToMarkdown(html)).toBe(["| 名前 | 期限 |", "| --- | --- |", "| 山田 | a\\|b |", "", "> 引用", "", "- [x] 済み", "- [ ] 未"].join("\n"));
  });
  it("Word の太字（style）と不要なタグを処理し、ただの文字は対象外", () => {
    expect(htmlToMarkdown('<style>p{}</style><p class="MsoNormal"><span style="font-weight:bold">太字</span> と *星*</p>')).toBe("**太字** と \\*星\\*");
    expect(looksLikeRichHtml("<span>ただの文字</span>")).toBe(false);
    expect(looksLikeRichHtml("<meta charset=utf-8><b>x</b>")).toBe(true);
  });
});
