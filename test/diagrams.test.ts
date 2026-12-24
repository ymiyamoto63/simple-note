// @vitest-environment happy-dom
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { slashSource } from "../src/editor/complete";
import { DIAGRAMS, diagramCode } from "../src/features/diagrams/domain/diagrams";
import { diagramSource } from "../src/features/diagrams/editor/diagrams";

const at = (doc: string, explicit = false) => {
  const pos = doc.indexOf("^");
  return new CompletionContext(EditorState.create({ doc: doc.replace("^", "") }), pos, explicit);
};
const labels = (r: ReturnType<typeof diagramSource>) => r?.options.map((o) => o.label) ?? [];

describe("図のひな形", () => {
  it("カーソルの印は1つだけ取り除き、ER図の線（||--o{）は残す", () => {
    const er = diagramCode(DIAGRAMS.find((d) => d.label === "ER図")!);
    expect(er.text).toContain("\n  顧客 ||--o{ 受注");
    expect(er.text.slice(er.cursor)).toMatch(/^顧客/);
    for (const d of DIAGRAMS) expect(diagramCode(d).text.startsWith(d.word)).toBe(true);
  });

  it("ガントは今日から始まる", () => {
    expect(diagramCode(DIAGRAMS.find((d) => d.word === "gantt")!, new Date(2026, 0, 5)).text).toContain("2026-01-05, 5d");
  });

  it("空の mermaid ブロックで種類を選べる。何も打っていなければ開かれた時だけ", () => {
    expect(labels(diagramSource(at("```mermaid\n^\n```", true)))).toHaveLength(DIAGRAMS.length);
    expect(diagramSource(at("```mermaid\n^\n```"))).toBeNull();
    expect(labels(diagramSource(at("```mermaid\ner^\n```")))[0]).toBe("ER図");
  });

  it("種類の名前を打ち切った時・中身がある時・ほかのコードでは出さない", () => {
    expect(diagramSource(at("```mermaid\nerDiagram^\n```", true))).toBeNull();
    expect(diagramSource(at("```mermaid\nflowchart LR\n^\n```", true))).toBeNull();
    expect(diagramSource(at("```sql\n^\n```", true))).toBeNull();
  });

  it("/ メニューは、打った時だけ図の種類を混ぜる", () => {
    expect(labels(slashSource(at("/^")))).not.toContain("ER図");
    expect(labels(slashSource(at("/er^")))).toContain("ER図");
    expect(labels(slashSource(at("/構成図^")))[0]).toBe("アーキテクチャ図");
    expect(labels(slashSource(at("/図^")))[0]).toBe("図");
  });
});
