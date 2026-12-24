import { describe, expect, it } from "vitest";
import { applyEntries, isOwnPrompt, minutesPrompt, minutesSource, planMinutes, taskText } from "../src/features/copilot/domain/minutes";
import { parseDecisions } from "../src/features/decisions/domain/decisions";
import { parseTasks } from "../src/features/tasks/domain/tasks";

const now = new Date(2026, 11, 24);
const people = ["佐藤太郎", "田中 花子", "鈴木一郎", "鈴木次郎"];
const plan = (body: string, answer: string) => planMinutes(body, answer, people, now);
const run = (body: string, answer: string) => applyEntries(body, plan(body, answer).entries);

const ANSWER = "```markdown\n## 決定事項\n- 公開は1/20\n\n## 未決事項\n- 予算の上限\n\n## やること\n- [ ] 見積もりを送る @佐藤 〆12/25\n```";

describe("Copilot で議事録を仕上げる", () => {
  it("渡す文に、メモ・題名・書いた日が入る。メタデータと作成日時は渡さない", () => {
    const source = minutesSource("---\ntype: 議事録\n---\n2026-12-24 10:00\n\n佐藤さんが見積もり");
    expect(source).toBe("佐藤さんが見積もり");
    const p = minutesPrompt(source, "定例", now);
    expect(p).toContain("2026年12月24日（木）");
    expect(p).toContain('メモ（題名：定例）：\n\n"""\n佐藤さんが見積もり\n"""');
    expect(isOwnPrompt(p)).toBe(true);
    expect(isOwnPrompt(ANSWER)).toBe(false);
  });

  it("見出しが無ければ最後に作り、今の一覧で読める", () => {
    const after = run("2026-12-24 10:00\n\n走り書き\n", ANSWER);
    expect(after).toBe("2026-12-24 10:00\n\n走り書き\n\n## 決定事項\n\n- 公開は1/20\n\n## 未決事項\n\n- 予算の上限\n\n## やること\n\n- [ ] 見積もりを送る @佐藤太郎 〆12/25\n");
    expect(parseDecisions(after).map((d) => [d.kind, d.text])).toEqual([["decided", "公開は1/20"], ["open", "予算の上限"]]);
    expect(parseTasks(after)).toHaveLength(1);
    // 同じ答えをもう一度貼っても増えない
    expect(plan(after, ANSWER)).toEqual({ entries: [], same: 3 });
  });

  it("見出しがあればその下に足し、「なし」やひな形の空の項目は置き換える", () => {
    expect(run("### 決定事項\n- 甲\n\n### 宿題\n- [ ] \n### 次回\n1/7", ANSWER)).toBe(
      "### 決定事項\n- 甲\n- 公開は1/20\n\n### 宿題\n- [ ] 見積もりを送る @佐藤太郎 〆12/25\n\n### 次回\n1/7\n\n### 未決事項\n\n- 予算の上限\n",
    );
    expect(run("## 未決事項\n- なし\n", "## 決定事項\n- 乙\n## 未決事項\n- 丙")).toBe("## 決定事項\n\n- 乙\n\n## 未決事項\n- 丙\n");
    expect(run("## 決定事項\n本文\n\n## 他", "## 決定事項\n- 乙")).toBe("## 決定事項\n本文\n\n- 乙\n\n## 他");
  });

  it("もうあるやることには、欠けている担当と期限だけを足す", () => {
    const { entries } = plan("- [ ] 見積もりを送る。", ANSWER);
    expect(entries.find((e) => e.kind === "task")).toMatchObject({ before: "- [ ] 見積もりを送る。", lines: ["- [ ] 見積もりを送る。 @佐藤太郎 〆12/25"] });
    expect(plan("- [ ] 見積もりを送る @田中 〆1/8", "## やること\n- [ ] 見積もりを送る @佐藤 〆12/25")).toEqual({ entries: [], same: 1 });
    expect(plan("- [x] 見積もりを送る", "## やること\n- [ ] 見積もりを送る")).toEqual({ entries: [], same: 1 });
  });

  it("ひらがなや記号の入った名前でも、同じやることと分かる", () => {
    const names = ["佐藤さくら", "田中-A"];
    const answer = "## やること\n- [ ] 甲 @佐藤\n- [ ] 乙 @田中\n- [ ] 丙 @佐藤さくら";
    const { entries } = planMinutes("- [ ] 甲\n- [ ] 乙", answer, names, now);
    expect(entries.map((e) => [e.before, e.lines[0]])).toEqual([["- [ ] 甲", "- [ ] 甲 @佐藤さくら"], ["- [ ] 乙", "- [ ] 乙 @田中-A"], [undefined, "- [ ] 丙 @佐藤さくら"]]);
    expect(planMinutes(applyEntries("- [ ] 甲\n- [ ] 乙", entries), answer, names, now)).toEqual({ entries: [], same: 3 });
  });

  it("頼んだ形と違う答えも読む（太字の見出し・入れ子・表・前後の説明）", () => {
    const lines = (a: string) => plan("", a).entries.map((e) => e.lines);
    expect(lines("整理しました。\n\n**決定事項**\n\n* 甲\n  * 理由\n\n**やること：**\n\n1. 資料を直す\n   - **担当**：田中さん\n   - **期限**：2026年12月25日（金）\n\n必要なら文面も作れます。")).toEqual([
      ["- 甲", "  - 理由"],
      ["- [ ] 資料を直す @田中花子 〆12/25"],
    ]);
    expect(lines("## アクションアイテム\n| No | 内容 | 担当 | 期限 |\n| --- | --- | --- | --- |\n| 1 | 資料を直す | 佐藤 | 12/25 |\n| 2 | 連絡する | 未定 | - |")).toEqual([["- [ ] 資料を直す @佐藤太郎 〆12/25"], ["- [ ] 連絡する"]]);
    expect(lines("決定事項\n甲\n\n未決事項\nなし\n\n## まとめ\n- 関係ない")).toEqual([["- 甲"]]);
    expect(lines("関係ない文章\n- 項目")).toEqual([]);
  });

  it("担当と期限の書き方をそろえる。人が決められない時や日付でない期限は、書いてあるまま残す", () => {
    const t = (s: string) => taskText(s, people, now);
    expect(t("送る（担当：佐藤、期限：12/25）")).toBe("送る @佐藤太郎 〆12/25");
    expect(t("送る（担当：田中 花子）")).toBe("送る @田中花子");
    expect(t("送る @鈴木 〆1/10")).toBe("送る @鈴木 〆1/10");
    expect(t("送る（期限：来週中）")).toBe("送る（期限：来週中）");
    expect(t("送る（担当：未定、期限：未定）")).toBe("送る");
    expect(t("A社（東京）へ送る")).toBe("A社（東京）へ送る");
  });
});
