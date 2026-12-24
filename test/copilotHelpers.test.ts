import { describe, expect, it } from "vitest";
import { cleanAnswer, diagramOf, insertBelow, localLinks, losesLines, mergeParts, partsOf, replaceText, tableOf } from "../src/features/copilot/domain/answer";
import { DRAFT_KINDS, draftPrompt, readDraft, WBS } from "../src/features/copilot/domain/draft";
import { askPrompt, digestPrompt, excerpt, isQuestion, pack, rank, wordsOf } from "../src/features/copilot/domain/material";
import { applyEntries, planMinutes, REVIEW, reviewPrompt } from "../src/features/copilot/domain/minutes";

const now = new Date(2026, 11, 25);

describe("答えの取り込み", () => {
  it("本文に入れる所だけを取り出す", () => {
    expect(cleanAnswer("直しました。\n\n```markdown\n## 甲\n本文\n```\n\nほかにもあれば")).toBe("## 甲\n本文");
    expect(cleanAnswer("```\n本文\n```")).toBe("本文");
    expect(cleanAnswer('"""\n本文\n"""')).toBe("本文");
    // 中にコードがあるだけの文章は、そのまま
    const code = "説明\n\n```ts\nconst a = 1;\n```";
    expect(cleanAnswer(code)).toBe(code);
    expect(cleanAnswer("````markdown\n前\n```ts\na\n```\n後\n````")).toBe("前\n```ts\na\n```\n後");
  });

  it("違いを1か所ずつ選べる。空行だけの違いは数えない", () => {
    const before = "一行目\n\n二行目\n三行目\n四行目";
    const after = "一行目を直した\n二行目\n三行目\n四行目\n五行目";
    const parts = partsOf(before, after);
    const ids = parts.flatMap((p) => ("same" in p ? [] : [p.id]));
    expect(ids).toEqual([0, 1]);
    expect(mergeParts(parts, () => false)).toBe(before);
    expect(mergeParts(parts, (id) => id === 1)).toBe(`${before}\n五行目`);
    expect(partsOf("a\n\nb", "a\nb").every((p) => "same" in p)).toBe(true);
    expect(mergeParts(partsOf("a\n\nb", "a\nb"), () => true)).toBe("a\n\nb");
  });

  it("答えが途中で切れていて行が大きく減る所を見分ける", () => {
    const lost = (a: string, b: string) => partsOf(a, b).flatMap((p) => ("same" in p ? [] : [losesLines(p)]));
    expect(lost("a\nb\nc\nd", "a")).toEqual([true]);
    expect(lost("a\nb", "a2\nb")).toEqual([false]);
  });

  it("同じ文が2つあれば、選んでいた方を直す。もう無ければ直さない", () => {
    expect(replaceText("甲\n乙\n甲", "甲", 4, "丙")).toBe("甲\n乙\n丙");
    expect(replaceText("乙", "甲", 0, "丙")).toBeNull();
    expect(insertBelow("前\n甲の行\n後", "甲", 2, "足す")).toBe("前\n甲の行\n\n足す\n\n後");
    expect(insertBelow("前\n", "", 0, "足す")).toBe("前\n\n足す\n");
    expect(insertBelow("", "", 0, "足す")).toBe("足す\n");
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

describe("図と予定表の下書き", () => {
  it("どの種類でも、ノートで使える見本を添える", () => {
    for (const kind of DRAFT_KINDS) {
      const p = draftPrompt(kind, "本文", "題", "", now);
      expect(readDraft(kind, p.slice(p.indexOf("見本")), now)).not.toBeNull();
    }
    expect(draftPrompt(WBS, "", "題", "移行の計画", now)).toContain("作りたい物：移行の計画");
  });
  it("前後に説明があっても、言葉の印が無くても、図と表を取り出す", () => {
    expect(diagramOf("こちらです。\n```mermaid\nflowchart TD\n  A --> B\n```\n以上")).toBe("flowchart TD\n  A --> B");
    expect(diagramOf("```\nsequenceDiagram\n  A->>B: x\n```")).toBe("sequenceDiagram\n  A->>B: x");
    expect(diagramOf("図は作れません")).toBeNull();
    expect(tableOf("表です\n\n| 作業 | 開始 | 終了 |\n|---|---|---|\n| 甲 | 2026-12-25 | 2026-12-28 |\n\n以上")).toBe("| 作業 | 開始 | 終了 |\n|---|---|---|\n| 甲 | 2026-12-25 | 2026-12-28 |");
    expect(readDraft(WBS, "| 名前 | 値 |\n|---|---|\n| a | b |", now)).toBeNull();
    expect(readDraft(WBS, "| 作業 | 開始 | 終了 |\n|---|---|---|\n| 甲 | 2026-12-25 | 2026-12-28 |\n| 乙 | 未定 | 2026-12-28 |", now)?.bad).toBe(1);
  });
});

describe("ノートに質問する", () => {
  it("質問から探す言葉を取り出す", () => {
    const words = (q: string) => wordsOf(q).map((w) => w.text);
    expect(words("本番のサーバー証明書を更新する手順は？")).toEqual(expect.arrayContaining(["本番", "サーバー", "証明書", "更新", "手順"]));
    expect(words("障害対応手順はどこ")).toEqual(["障害対応手順", "障害", "対応", "手順"]);
    expect(words("打ち合わせの API v2")).toEqual(["打ち合わせ", "API", "v2"]);
    expect(words("あれはどう？")).toEqual([]);
    expect(["証明書はどこ", "リリースの手順は？", "権限とは"].map(isQuestion)).toEqual([true, true, false]);
    expect(["会議", "リリース手順", "議事録 12/25"].some(isQuestion)).toBe(false);
  });

  it("題名にある言葉と、珍しい言葉のあるページを上に出す", () => {
    const pages = [..."abcdef"].map((id) => ({ id, title: id === "c" ? "証明書の更新" : "メモ" }));
    const common = pages.map((p) => ({ id: p.id, score: 3 }));
    expect(rank([{ text: "サーバー", weight: 1 }, { text: "証明書", weight: 1 }], [common, [{ id: "b", score: 3 }]], pages).slice(0, 2)).toEqual(["c", "b"]);
    // 消えたページは出さない
    expect(rank([{ text: "甲", weight: 1 }], [[{ id: "z", score: 3 }]], pages)).toEqual([]);
  });

  it("長いページは、言葉のある所を優先して字数に収める", () => {
    const filler = Array.from({ length: 12 }, (_, i) => `## 章${i}\n${"あ".repeat(400)}`).join("\n\n");
    const body = `${filler}\n\n## 更新の手順\n証明書を差し替える\n\n${filler}`;
    const e = excerpt(body, [{ text: "証明書", weight: 1 }], 1500);
    expect(e.whole).toBe(false);
    expect(e.text).toContain("## 更新の手順\n証明書を差し替える");
    expect(e.text).toContain("（中略）");
    expect(e.text.length).toBeLessThanOrEqual(1500);
    const one = excerpt("い".repeat(5000), [], 1500);
    expect(one.text.length).toBeGreaterThan(400);
    expect(one.text.length).toBeLessThanOrEqual(1500);
    const packed = pack(Array.from({ length: 20 }, () => ({ body })), [], 8000);
    expect(packed.reduce((n, m) => n + m.text.length, 0)).toBeLessThanOrEqual(8000);
    expect(packed.length).toBeGreaterThan(2);
  });

  it("渡す文に、質問・材料・リンクが入る", () => {
    const m = { title: "手順", url: "https://note/p/1", updated: "2026/12/25", text: "差し替える" };
    expect(askPrompt("更新は？", [m])).toContain("質問：更新は？");
    expect(askPrompt("更新は？", [m])).toContain("### 資料1：手順\nリンク：https://note/p/1");
    const d = digestPrompt({ workspace: "開発", form: "weekly", days: 7, today: now, late: [{ text: "甲", page: "定例" }], tasks: [], open: [], decided: [], materials: [m] });
    expect(d).toContain("期限切れのやること：\n- 甲（定例）\n\n残っているやること：\n- なし");
    expect(d).toContain("2026年12月25日");
  });
});
