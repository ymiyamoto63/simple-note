// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { markdownToHtml } from "../src/editor/copyHtml";

const html = (md: string) => markdownToHtml(md, "https://note:8443")?.replace(/^<div data-light-notes="">([^]*)<\/div>$/, "$1");

describe("コピーに付ける書式", () => {
  it("書式の無い文章には付けない", () => {
    expect(html("ただの文章\n2行目\n\n次の段落")).toBeUndefined();
  });
  it.each([
    ["## 議題", "<h2>議題</h2>"],
    ["**「重要」**です ~~旧~~ `a<b`", "<p><strong>「重要」</strong>です <s>旧</s> <code>a&lt;b</code></p>"],
    ["- 親\n  - 子1\n  - 子2\n- 次", "<ul><li>親<ul><li>子1</li><li>子2</li></ul></li><li>次</li></ul>"],
    ["3. 三\n4. 四", '<ol start="3"><li>三</li><li>四</li></ol>'],
    ["- [ ] まだ\n- [x] 済み", "<ul><li>☐ まだ</li><li>☑ 済み</li></ul>"],
    ["    - 字下げした項目\n    - だけを選んだ", "<ul><li>字下げした項目</li><li>だけを選んだ</li></ul>"],
    ["[定例](/p/abc) と https://example.com/a", '<p><a href="https://note:8443/p/abc">定例</a> と <a href="https://example.com/a">https://example.com/a</a></p>'],
    ["[危ない](javascript:alert(1))", "<p>危ない</p>"],
    ["![図](/f/a.png)", '<p><a href="https://note:8443/f/a.png">画像（図）</a></p>'],
    ["# 件\n1行目\n2行目", "<h1>件</h1><p>1行目<br>2行目</p>"],
    ["> 引用\n> 続き", "<blockquote><p>引用<br>続き</p></blockquote>"],
    ["```js\nif (a < b) {\n  x();\n}\n```", "<pre><code>if (a &lt; b) {\n  x();\n}</code></pre>"],
    ["<details>\n<summary>詳細</summary>\n\n本文\n\n</details>", "<p><strong>詳細</strong></p><p>本文</p>"],
    ["---\ntype: 議事録\n---\n# 件", "<h1>件</h1>"],
  ])("%s", (md, want) => expect(html(md)).toBe(want));
  it("表は罫線と揃えを付け、セルの中の書式と改行も移す", () => {
    const h = html("| 件 | 額 |\n| --- | ---: |\n| **A** 案<br>と B | 10 |\n| a\\|b |\n|  | - |")!;
    expect(h.replace(/ style="[^"]*text-align:(\w+)"/g, " $1").replace(/ style="[^"]*"/, "")).toBe("<table><thead><tr><th left>件</th><th right>額</th></tr></thead><tbody><tr><td left><strong>A</strong> 案<br>と B</td><td right>10</td></tr><tr><td left>a|b</td><td right></td></tr><tr><td left></td><td right>-</td></tr></tbody></table>");
  });
  it("本文に書いたタグは、動く HTML にならない", () => {
    expect(html("- <img src=x onerror=alert(1)>あ\n- a & b")).toBe("<ul><li>あ</li><li>a &amp; b</li></ul>");
    expect(html("<div>\n<!-<!-- x -->- a --><scr<script>ipt>b\n</div>")).not.toMatch(/<(?!\/?p>|br>)/);
  });
});

it("強調・注意書き・脚注も、書式を付けて写す", () => {
  const html = (s: string) => markdownToHtml(s)?.replace(/^<div[^>]*>|<\/div>$/g, "");
  expect(html("==大事==な話[^1]\n\n[^1]: 出典 A\n[^2]: 次")).toBe("<p><mark>大事</mark>な話<sup>[1]</sup></p><p><sup>[1]</sup> 出典 A</p><p><sup>[2]</sup> 次</p>");
  expect(html("> [!WARNING]\n> 消えます")).toBe("<blockquote><p><strong>注意</strong><br>消えます</p></blockquote>");
  expect(html("> [!NOTE] 前提\n> 中身\n>\n> 次")).toBe("<blockquote><p><strong>前提</strong><br>中身</p><p>次</p></blockquote>");
  expect(html("- a==1 && b==2")).toBe("<ul><li>a==1 &amp;&amp; b==2</li></ul>");
});
