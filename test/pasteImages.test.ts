// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { htmlToMarkdown } from "../src/editor/htmlToMarkdown";
import { livePreview } from "../src/editor/livePreview";
import { embeddedImage } from "../src/editor/paste";

const IMG = "https://img.example.com/a.jpg?width=1200";

describe("貼った文章の中の画像", () => {
  it("押すと大きい画像が開くだけのリンクは外し、ほかのページへのリンクは残す", () => {
    expect(htmlToMarkdown(`<p>前</p><figure><a href="https://img.example.com/a.jpg"><img alt="画像" src="${IMG}"></a></figure><p>後</p>`)).toBe(`前\n\n![画像](${IMG})\n\n後`);
    expect(htmlToMarkdown(`<a href="https://example.com/item"><img alt="品" src="${IMG}"></a>`)).toBe(`[![品](${IMG})](https://example.com/item)`);
  });
  it("画像と説明の段落を包んだリンクは、段落ごとに分ける", () => {
    expect(htmlToMarkdown(`<a href="https://example.com/x"><div><img src="${IMG}"></div><div>説明</div></a>`)).toBe(`[![](${IMG})](https://example.com/x)\n\n[説明](https://example.com/x)`);
  });
  it("後から読み込む画像は、仮の絵ではなく本物の URL にする", () => {
    expect(htmlToMarkdown(`<img src="data:image/gif;base64,R0lGOD" data-src="//img.example.com/b.png">`)).toBe("![](https://img.example.com/b.png)");
  });
  it("URL のかっこと空白、名前の改行と | で、画像の書き方が崩れない", () => {
    expect(htmlToMarkdown(`<img alt="図 [1]\n| 400" src="https://example.com/a (1).png">`)).toBe("![図 1 400](https://example.com/a%20%281%29.png)");
  });
  it("埋め込まれた画像は受け取った URL に替え、読めない画像は落とす", () => {
    const html = '<p>文<img alt="図" src="data:image/png;base64,AAAA"><img src="blob:https://x/1"><img src="file:///C:/a.png"></p>';
    expect(htmlToMarkdown(html, () => "blob:here")).toBe("文![図](blob:here)");
    expect(htmlToMarkdown(html)).toBe("文");
  });
  it("埋め込まれた画像をファイルにする。小さな目印や SVG は捨てる", () => {
    const file = embeddedImage(`data:image/png;base64,${"A".repeat(400)}`);
    expect([file?.type, file?.size]).toEqual(["image/png", 300]);
    expect(embeddedImage("data:image/gif;base64,R0lGOD")).toBeNull();
    expect(embeddedImage(`data:image/svg+xml;base64,${"A".repeat(400)}`)).toBeNull();
  });
});

describe("リンクの付いた画像の表示", () => {
  const make = (doc: string) => {
    const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), livePreview] });
    ensureSyntaxTree(state, doc.length);
    return new EditorView({ state, parent: document.body });
  };
  it("記法を見せずに画像を出し、リンク先へのボタンを付ける", () => {
    const { contentDOM } = make(`[![画像](${IMG})](https://example.com/x)`);
    expect(contentDOM.querySelector("img[src]")?.getAttribute("src")).toBe(IMG);
    expect(contentDOM.textContent).not.toContain("](");
    expect(contentDOM.querySelector('.cm-image-tools [title^="リンク先を開く"]')).not.toBeNull();
  });
  it("画像と文字の両方を包んだリンクは、文字の所だけがリンクになる", () => {
    const { contentDOM } = make(`[前![画像](${IMG})後](https://example.com/x)`);
    expect([...contentDOM.querySelectorAll(".cm-link")].map((e) => e.textContent)).toEqual(["前", "後"]);
    expect(contentDOM.querySelectorAll("img[src]")).toHaveLength(1);
  });
  it("リンクの無い画像には、リンク先のボタンを出さない", () => {
    expect(make(`![画像](${IMG})`).contentDOM.querySelector('[title^="リンク先を開く"]')).toBeNull();
  });
});
