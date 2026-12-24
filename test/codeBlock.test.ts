// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { codeLangSource, codeLanguages } from "../src/editor/codeLang";
import { livePreview } from "../src/editor/livePreview";

const ctx = (doc: string, explicit = false) => new CompletionContext(EditorState.create({ doc }), doc.indexOf("|") < 0 ? doc.length : doc.indexOf("|"), explicit);

describe("コードブロックの言語", () => {
  it("py・ps1・C# などの別名も言語として認識する", () => {
    const find = codeLanguages(languages);
    expect(find("py")?.name).toBe("Python");
    expect(find("ps1")?.name).toBe("PowerShell");
    expect(find("C#")?.name).toBe("C#");
    expect(find("xml")?.name).toBe("XML");
    expect(find("java")?.name).toBe("Java");
  });

  it("開始の ``` の後ろでだけ候補を出し、閉じる ``` では出さない", () => {
    expect(codeLangSource(ctx("```", true))?.options.map((o) => o.label)).toContain("Python");
    expect(codeLangSource(ctx("```ja"))?.options.map((o) => o.label)).toEqual(["Java", "JavaScript"]);
    // 何も打っていない時は、明示的に開いた時だけ（``` + Enter で勝手に言語が入らない）
    expect(codeLangSource(ctx("```"))).toBeNull();
    expect(codeLangSource(ctx("```py\nx = 1\n```", true))).toBeNull();
  });

  it("言語を選ぶと本文に名前が入り、中身の行へ移る", () => {
    const doc = "```c\n\n```";
    const view = new EditorView({ state: EditorState.create({ doc, selection: { anchor: 4 } }) });
    const res = codeLangSource(new CompletionContext(view.state, 4, false))!;
    const cs = res.options.find((o) => o.label === "C#")!;
    (cs.apply as (v: EditorView, c: unknown, f: number, t: number) => void)(view, cs, res.from, 4);
    expect(view.state.doc.toString()).toBe("```csharp\n\n```");
    expect(view.state.selection.main.head).toBe("```csharp\n".length);
  });
});

describe("コードブロックの ``` を隠す", () => {
  const make = (doc: string, anchor: number) => {
    const state = EditorState.create({ doc, selection: { anchor }, extensions: [markdown({ base: markdownLanguage }), livePreview] });
    ensureSyntaxTree(state, state.doc.length);
    return new EditorView({ state, parent: document.body });
  };
  const fences = (view: EditorView) => [...view.contentDOM.querySelectorAll(".cm-code")].map((l) => l.textContent);

  it("フォーカスがない時は ``` と言語名を隠し（コピーのボタンだけ出す）、本文は残す", () => {
    const view = make("段落\n\n```python\nx = 1\n```", 0);
    expect(fences(view)).toEqual(["コピー", "x = 1", ""]);
    expect(view.state.doc.toString()).toBe("段落\n\n```python\nx = 1\n```");
  });
});

describe("新規ノートの作成日時表示", () => {
  const make = (doc: string) => {
    const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), livePreview] });
    ensureSyntaxTree(state, state.doc.length);
    return new EditorView({ state, parent: document.body });
  };

  it("先頭行が作成日時形式なら控えめな表示クラスを付け、本文は変更しない", () => {
    const doc = "2026-01-05 09:03\n\nメモ";
    const view = make(doc);
    expect(view.contentDOM.querySelector(".cm-note-stamp")?.textContent).toBe("2026-01-05 09:03");
    expect(view.state.doc.toString()).toBe(doc);
  });

  it("日時形式でない先頭行には表示クラスを付けない", () => {
    const view = make("2026-01-05\n\nメモ");
    expect(view.contentDOM.querySelector(".cm-note-stamp")).toBeNull();
  });
});
