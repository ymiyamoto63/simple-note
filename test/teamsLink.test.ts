import { describe, expect, it } from "vitest";
import type { Page } from "../shared/types";
import { dateTime, isNoteHead, placeLabel, quoteBody, splitMessage, talksIn, teamsPlace } from "../src/features/teams/domain/teamsLink";

const AT = new Date(2026, 11, 24, 15, 30).getTime();
const chat = (thread: string, at = AT) => `https://teams.microsoft.com/l/message/${thread}/${at}?context=%7B%22contextType%22%3A%22chat%22%7D`;
const meeting = chat("19:meeting_abc@thread.v2");
const channel = `https://teams.microsoft.com/l/message/19%3Aabc%40thread.tacv2/${AT}?tenantId=t&groupId=g&parentMessageId=${AT}&teamName=%E9%96%8B%E7%99%BA&channelName=%E4%B8%80%E8%88%AC&createdTime=${AT}`;
const page = (id: string, folder: string | null, body: string, updatedAt = 1) => ({ id, title: id, folder, body, updatedAt }) as Page;

describe("Teams のリンクから場所と日時を読む", () => {
  it.each([
    [meeting, "Teams 会議チャット 2026-12-24 15:30"],
    [chat("19:a_b@unq.gbl.spaces"), "Teams 個別チャット 2026-12-24 15:30"],
    [chat("19:abc@thread.v2"), "Teams グループチャット 2026-12-24 15:30"],
    [channel, "Teams 開発 / 一般 2026-12-24 15:30"],
    [chat("19:abc@thread.v2", 1), "Teams グループチャット"],
  ])("%s", (url, label) => expect(placeLabel(teamsPlace(url)!)).toBe(label));
  it("会話を指さないリンクや、よそのサイト、壊れた URL は読まない", () => {
    for (const u of ["https://teams.microsoft.com/l/meetingrecap?x=1", `https://example.com/l/message/19:a@thread.v2/${AT}`, "https://evilteams.microsoft.com.example.com/l/message/a/1", "https://teams.microsoft.com/l/message/%E0%A4%A/1", "x"])
      expect(teamsPlace(u)).toBeNull();
  });
});

describe("控えにする", () => {
  it("リンクだけ、リンクと本文（前後どちらでも）を分ける", () => {
    expect(splitMessage(meeting)).toMatchObject({ rest: "", place: { url: meeting } });
    expect(splitMessage(`佐藤\r\n了解です\r\n${meeting}`)?.rest).toBe("佐藤\n了解です");
    expect(splitMessage(`${meeting}\n了解です`)?.rest).toBe("了解です");
  });
  it("文中のリンクや、リンクが2つある文章は控えにしない", () => {
    expect(splitMessage(`参考 ${meeting} です`)).toBeNull();
    expect(splitMessage(`${meeting}\n${channel}`)).toBeNull();
    expect(splitMessage("https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0")).toBeNull();
  });
  it("引用にする。空の行で引用が切れない", () => {
    expect(quoteBody("\n[15:12] 佐藤\r\n\r\n  了解です\n\n")).toBe("> 15:12 佐藤\n>\n>   了解です");
    expect(isNoteHead(`> [Teams](${meeting})`)).toBe(true);
    expect(isNoteHead(`> 参考 [Teams](${meeting})`)).toBe(false);
  });
});

describe("話した場所", () => {
  it("配下も含めて新しい順に集め、同じ会話は中身のある方にまとめる", () => {
    const old = chat("19:abc@thread.v2", AT - 86400_000);
    const join = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d";
    const pages = [
      page("a", "A社", `- [会議](${join})\n\n> [Teams](${old})\n> **見積**は明日\n> 送ります\n\n次の段落`),
      page("b", "A社/設計", `- [ ] 仕様の確認 [Teams のメッセージ](${meeting})`),
      page("c", "A社", meeting, 9),
      page("d", "B社", channel),
      page("e", "A社", `\`\`\`\n${channel}\n\`\`\``),
      page("f", null, channel),
    ];
    const got = talksIn(pages, "A社");
    expect(got.map((t) => [t.page.id, t.where, t.at && dateTime(t.at), t.text])).toEqual([
      ["b", "会議チャット", "2026-12-24 15:30", "仕様の確認 Teams のメッセージ"],
      ["a", "グループチャット", "2026-12-23 15:30", "見積は明日 送ります"],
      ["a", "会議", null, "会議"],
    ]);
    expect(talksIn(pages, "A社/設計")).toHaveLength(1);
  });
});
