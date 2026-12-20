import { describe, expect, it } from "vitest";
import { Db } from "../server/db.ts";
import type { Graph } from "../server/graph.ts";
import { meetingImporter, renderMeeting } from "../server/meetings.ts";

describe("Teams 会議 → 議事録ページ", () => {
  it("要約・宿題・リンクを Markdown にする（日付は日本時間）", () => {
    const { title, body } = renderMeeting(
      {
        subject: "定例",
        startDateTime: "2026-12-18T01:00:00Z",
        endDateTime: "2026-12-18T01:30:00Z",
        participants: { organizer: { identity: { user: { displayName: "佐藤" } } }, attendees: [{ identity: { user: { displayName: "鈴木" } } }] },
      },
      {
        id: "i1",
        recapUrl: "https://teams.microsoft.com/recap",
        meetingNotes: [{ title: "リリース", text: "12/24 に決定", subpoints: [{ title: "凍結", text: "12/22 18時" }] }],
        actionItems: [{ text: "リリースノートを書く", ownerDisplayName: "田中" }],
      },
    );
    expect(title).toBe("定例 2026-12-18");
    expect(body).toContain("日時：2026-12-18 10:00〜10:30");
    expect(body).toContain("参加：佐藤、鈴木");
    expect(body).toContain("### リリース");
    expect(body).toContain("- **凍結**：12/22 18時");
    expect(body).toContain("- [ ] リリースノートを書く（田中）");
    expect(body).toContain("[録画と振り返りを Teams で開く](https://teams.microsoft.com/recap)");
  });
  it("終わった会議の要約を1回だけページにする（同じ会議の別メンバー分も重複させない）", async () => {
    const db = new Db(":memory:");
    const now = Date.parse("2026-12-18T06:00:00Z");
    const calls: string[] = [];
    const fake = {
      async json(path: string) {
        calls.push(path);
        if (path.startsWith("/users/") && path.includes("?$select=id")) return { id: path.includes("a%40") ? "11111111-1111-1111-1111-111111111111" : "22222222-2222-2222-2222-222222222222" };
        if (path.includes("/calendarView")) return { value: [
          { subject: "定例", isOnlineMeeting: true, onlineMeeting: { joinUrl: "https://teams/j/1" }, end: { dateTime: "2026-12-18T02:00:00.0000000" } },
          { subject: "まだ続いている", isOnlineMeeting: true, onlineMeeting: { joinUrl: "https://teams/j/2" }, end: { dateTime: "2026-12-18T07:00:00.0000000" } },
        ] };
        if (path.includes("/onlineMeetings?$filter")) return { value: [{ id: "m1", subject: "定例", startDateTime: "2026-12-18T01:00:00Z", endDateTime: "2026-12-18T02:00:00Z", joinWebUrl: "https://teams/j/1" }] };
        if (path.endsWith("/aiInsights?$select=id")) return { value: [{ id: path.includes("1111") ? "ia" : "ib" }] };
        if (path.includes("/aiInsights/")) return { id: "x", meetingNotes: [{ title: "議題", text: "決まった" }], actionItems: [] };
        throw new Error("unexpected " + path);
      },
      async raw() {
        throw new Error("no");
      },
    } as unknown as Graph;
    const written: string[] = [];
    const imp = meetingImporter(db, fake, { users: ["a@example.com", "b@example.com"], folder: "議事録" }, (id) => written.push(id), { info() {}, warn() {} } as unknown as Console);
    expect(await imp.run(now)).toBe(1);
    expect(await imp.run(now)).toBe(0);
    const { pages } = db.changes(0);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ title: "定例 2026-12-18", folder: "議事録", tags: ["会議"], updatedBy: "Teams 会議" });
    expect(written).toEqual([pages[0].id]);
    expect(calls.some((c) => c.includes("j/2"))).toBe(false);
  });
});
