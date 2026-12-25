import { describe, expect, it } from "vitest";
import { DAILY_PROMPT, isDailyPrompt, isNoMeeting, looksPrivate, splitMeetings } from "../src/features/teams/domain/daily";
import { recapBody } from "../src/features/teams/domain/recap";

const people = ["田中", "佐藤 太郎"];
const A = `# 会議：開発定例
日時：2026-12-24 10:00〜10:30
参加者：田中、佐藤

## 要約
- 凍結の話

## 決定事項
- 24日に出す

## 宿題
- 下書き @田中 〆12/25`;
const B = `# 会議：設計レビュー
日時：2026-12-24 15:00〜16:00

## 要約
- 認証の話`;

describe("まとめて書いた答え → 会議ごと", () => {
  const both = [
    { name: "開発定例", day: "2026-12-24", time: "10:00〜10:30", attendees: "田中、佐藤", summary: "- 凍結の話", decided: ["- 24日に出す"], tasks: ["- [ ] 下書き @田中 〆12/25"] },
    { name: "設計レビュー", day: "2026-12-24", time: "15:00〜16:00", summary: "- 認証の話", tasks: [] },
  ];

  it("1つのコードブロックでも、会議ごとでも、包まれていなくても分ける", () => {
    expect(splitMeetings(`${A}\n\n${B}`, people)).toMatchObject({ meetings: both, rest: "" });
    expect(splitMeetings(`\`\`\`markdown\n${A}\n\n${B}\n\`\`\``, people)).toMatchObject({ meetings: both, rest: "" });
    expect(splitMeetings(`\`\`\`markdown\n${A}\n\`\`\`\n\n\`\`\`markdown\n${B}\n\`\`\``, people)).toMatchObject({ meetings: both, rest: "" });
  });

  it("前置きと後書きは会議に混ぜず、分けて返す", () => {
    expect(splitMeetings(`まとめました。\n\n\`\`\`markdown\n${A}\n\n${B}\n\`\`\`\n\nほかに必要ですか？`, people)).toMatchObject({ meetings: both, rest: "まとめました。\n\n\nほかに必要ですか？" });
  });

  it("見出しの深さや太字への崩れを許し、中のコードブロックでは切らない", () => {
    const d = splitMeetings("**会議：定例**\n\n要約の文\n\n### 会議2：確認\n\n```sql\n# 会議：これは中身\n```\n続き", people);
    expect(d.meetings.map((m) => m.name)).toEqual(["定例", "確認"]);
    const wrapped = splitMeetings("```markdown\n# 会議：確認\n## 要約\n```sql\nselect 1\n```\n続き\n```\n後書き", people);
    expect(wrapped.meetings[0]?.summary).toBe("```sql\nselect 1\n```\n続き");
    expect(wrapped.rest).toBe("後書き");
  });

  it("1件の要約は分けない。頼む文と「会議なし」を見分ける", () => {
    expect(splitMeetings("件名：開発定例\n\n会議：10時から\n\n## 宿題\n- 下書き", people).meetings).toEqual([]);
    expect(isDailyPrompt(DAILY_PROMPT)).toBe(true);
    expect([isNoMeeting("会議なし"), isNoMeeting("```markdown\n会議なし。\n```"), isNoMeeting("会議なしで進める")]).toEqual([true, true, false]);
  });

  it("頼む文に書いた形を、そのまま読める", () => {
    const [m] = splitMeetings(DAILY_PROMPT.slice(DAILY_PROMPT.indexOf("```")), people).meetings;
    expect(m && recapBody(m, m.day)).toContain("## 決定事項\n\n- 内容\n\n## 未決事項\n\n- 内容\n\n## 宿題\n\n- [ ] 内容 @名前 〆12/25");
  });

  it("内輪の会議らしい名前を見分ける", () => {
    expect(["田中 1on1", "期末面談", "1:1 佐藤"].map(looksPrivate)).toEqual([true, true, true]);
    expect(["開発定例", "2026-11-11 レビュー", "11:15 確認"].map(looksPrivate)).toEqual([false, false, false]);
  });
});
