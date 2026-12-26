import { describe, expect, it } from "vitest";
import { cleanAnswer, localLinks } from "../src/features/copilot/domain/answer";
import { digestPrompt, excerpt, pack } from "../src/features/copilot/domain/material";
import { applyEntries, planMinutes, REVIEW, reviewPrompt } from "../src/features/copilot/domain/minutes";

const now = new Date(2026, 11, 25);

describe("答えの整え方", () => {
  it("本文に入れる所だけを取り出す", () => {
    expect(cleanAnswer("直しました。\n\n```markdown\n## 甲\n本文\n```\n\nほかにもあれば")).toBe("## 甲\n本文");
    expect(cleanAnswer("```\n本文\n```")).toBe("本文");
    expect(cleanAnswer('"""\n本文\n"""')).toBe("本文");
    // 中にコードがあるだけの文章は、そのまま
    const code = "説明\n\n```ts\nconst a = 1;\n```";
    expect(cleanAnswer(code)).toBe(code);
    expect(cleanAnswer("````markdown\n前\n```ts\na\n```\n後\n````")).toBe("前\n```ts\na\n```\n後");
  });

  it("ノートのページへの URL を、ページへのリンクに直す", () => {
    const title = (id: string) => (id === "01A" ? "手順" : undefined);
    expect(localLinks("[手順](https://note.local:8443/p/01A#準備) と https://note.local:8443/p/01A。", title)).toBe("[手順](/p/01A#準備) と [手順](/p/01A)。");
    expect(localLinks("[外](https://example.com/p/01B) https://example.com/x", title)).toBe("[外](https://example.com/p/01B) https://example.com/x");
  });
});

describe("設計書のレビュー", () => {
  it("観点と用語を添え、指摘をやることとして入れる", () => {
    const p = reviewPrompt("本文", "設計", "- 性能\n\n・運用", [{ term: "SLA", meaning: "約束する水準" }]);
    expect(p).toContain("確認の観点：\n- 性能\n- 運用\n");
    expect(p).toContain("- SLA：約束する水準");
    const plan = (answer: string) => planMinutes("# 設計\n本文", answer, [], now, REVIEW);
    const { entries } = plan("```markdown\n## レビュー指摘\n- [ ] 【API】失敗時が無い → 書く\n- [ ] 【DB】型が違う\n```");
    expect(applyEntries("## 設計\n本文\n", entries)).toBe("## 設計\n本文\n\n## レビュー指摘\n\n- [ ] 【API】失敗時が無い → 書く\n- [ ] 【DB】型が違う\n");
    // 見出しを変えて答えても読む
    expect(plan("いくつか気になります。\n\n### 1. 性能\n- 件数が増えた時が無い\n\n### 2. 運用\n- 監視が無い\n\n以上です。").entries.map((e) => e.lines[0])).toEqual(["- [ ] 件数が増えた時が無い", "- [ ] 監視が無い"]);
    expect(plan("## レビュー指摘\n- なし")).toEqual({ entries: [], same: 0 });
  });
});

describe("近況をまとめる", () => {
  it("長いページは、上から字数に収める", () => {
    const filler = Array.from({ length: 12 }, (_, i) => `## 章${i}\n${"あ".repeat(400)}`).join("\n\n");
    const body = `${filler}\n\n## 更新の手順\n証明書を差し替える\n\n${filler}`;
    const e = excerpt(body, 1500);
    expect(e.whole).toBe(false);
    expect(e.text).toContain("## 章0\n");
    expect(e.text).toContain("（中略）");
    expect(e.text.length).toBeLessThanOrEqual(1500);
    const one = excerpt("い".repeat(5000), 1500);
    expect(one.text.length).toBeGreaterThan(400);
    expect(one.text.length).toBeLessThanOrEqual(1500);
    const packed = pack(Array.from({ length: 20 }, () => ({ body })), 8000);
    expect(packed.reduce((n, m) => n + m.text.length, 0)).toBeLessThanOrEqual(8000);
    expect(packed.length).toBeGreaterThan(2);
  });

  it("渡す文に、材料・リンクが入る", () => {
    const m = { title: "手順", url: "https://note/p/1", updated: "2026/12/25", text: "差し替える" };
    const d = digestPrompt({ workspace: "開発", form: "weekly", days: 7, today: now, late: [{ text: "甲", page: "定例" }], tasks: [], open: [], decided: [], materials: [m] });
    expect(d).toContain("期限切れのやること：\n- 甲（定例）\n\n残っているやること：\n- なし");
    expect(d).toContain("### 資料1：手順\nリンク：https://note/p/1");
    expect(d).toContain("2026年12月25日");
  });
});
