import { describe, expect, it } from "vitest";
import type { Page } from "../shared/types";
import { lastMeeting, meetingName, readRecap, recapBody, seriesFolder } from "../src/features/teams/domain/recap";

const people = ["田中", "佐藤 太郎"];

describe("Teams の要約 → 議事録", () => {
  it("要約と宿題を分け、担当と細かい項目を残す", () => {
    const r = readRecap(
      `件名：会議の要約：開発定例
日時：2026年12月18日 10:00 - 10:30
参加者：佐藤、田中

**会議のメモ:**

### リリース
- **凍結**：12/22 18時

**フォローアップ タスク:**

- **リリースノート**：下書きを作る（田中）
  - 12/20 まで
- 環境を更新する（田中、佐藤太郎）

AI で生成されたコンテンツは誤りを含む可能性があります。`,
      people,
    );
    expect(r).toMatchObject({ name: "開発定例", day: "2026-12-18", time: "10:00〜10:30", attendees: "佐藤、田中" });
    expect(recapBody(r, r.day)).toBe(`---
type: 議事録
---

日時：2026-12-18 10:00〜10:30
参加：佐藤、田中

## 要約

### リリース

- **凍結**：12/22 18時

## 宿題

- [ ] **リリースノート**：下書きを作る（田中）
  - 12/20 まで
- [ ] 環境を更新する @田中 @佐藤太郎
`);
  });

  it("英語の見出しと、箇条書きの無い宿題も読む", () => {
    const r = readRecap("Meeting notes\n\nWe agreed on the date.\n\nFollow-up tasks:\n\nWrite the notes (Tanaka)\nUpdate staging (Sato)", people);
    expect(r.summary).toBe("We agreed on the date.");
    expect(r.tasks).toEqual(["- [ ] Write the notes (Tanaka)", "- [ ] Update staging (Sato)"]);
  });

  it("人ごとに並んだ宿題には担当を付け、知らない見出しからは要約に戻る", () => {
    const r = readRecap("## 宿題\n\n田中：\n- 下書き\n- 確認\n\n## 雑談\n\n- 忘年会", people);
    expect(r.tasks).toEqual(["- [ ] 下書き（田中）", "- [ ] 確認（田中）"]);
    expect(r.summary).toBe("### 雑談\n\n- 忘年会");
  });

  it("決定事項は、一覧に載る見出しに入れる", () => {
    const r = readRecap("要約の文\n\n## 決定事項\n- 24日に出す\n\n## 未決事項\n- 担当", people);
    expect(r).toMatchObject({ summary: "要約の文", decided: ["- 24日に出す"], open: ["- 担当"], tasks: [] });
  });

  it("見出しの無い文章は、そのまま要約に入れる。宿題なしは空にする", () => {
    expect(readRecap("一つ目\n\n- 二つ目\n  - 三つ目", people)).toMatchObject({ summary: "一つ目\n\n- 二つ目\n  - 三つ目", name: "", day: "", tasks: [] });
    expect(readRecap("## 宿題\n\nフォローアップ タスクはありません。", people).tasks).toEqual([]);
    expect(readRecap("AI の回答が誤っていた件を話した。原因は別の資料に書く。\n\n午後", people).summary).toContain("午後");
  });

  it("午後の付いた時刻は読み違えず、本文に残す", () => {
    const r = readRecap("日時：2026/12/18 午後1:00 - 2:00\n\n内容", people);
    expect(r).toMatchObject({ day: "2026-12-18", time: "" });
    expect(r.summary).toContain("午後1:00 - 2:00");
  });

  it("前回のページを、題名の日付を除いて探す", () => {
    expect(["開発定例 2026-12-18", "開発定例 12/18（金）", "開発定例 12月18日", "開発定例"].map(meetingName)).toEqual(Array(4).fill("開発定例"));
    const page = (title: string, folder: string, createdAt: number) => ({ title, folder, createdAt }) as Page;
    const pages = [page("開発定例 2026-12-04", "議事録", 1), page("開発定例 2026-12-11", "案件A/議事録", 2), page("開発定例", "ほか", 3)];
    expect(lastMeeting(pages, "開発定例")?.folder).toBe("案件A/議事録");
    expect(lastMeeting(pages, "")).toBeNull();
    expect(seriesFolder("A/B 定例")).toBe("議事録/A／B 定例");
  });
});
