import { describe, expect, it } from "vitest";
import { shortLink } from "../src/note/pasteUrl";

const id = "01JABCDEF0123456789ABCDEFG";
const pageOf = (x: string) => (x === id ? { title: "定例 [12/24]" } : undefined);

describe("貼った URL を短いリンクにする", () => {
  it("このアプリのページは、開いている名前が違ってもページ名になる", () => {
    expect(shortLink(`https://note-server:8443/p/${id}#議題`, pageOf)).toMatch(new RegExp(`^\\[定例 12/24\\]\\(/p/${id}#`));
    expect(shortLink(`http://192.168.1.5:8080/p/${id}`, pageOf)).toBe(`[定例 12/24](/p/${id})`);
    expect(shortLink("http://note-server:8080/p/01JABCDEF0123456789ABCDEFZ", pageOf)).toBeNull();
  });
  it.each([
    ["https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d", "Teams 会議"],
    ["https://teams.microsoft.com/meet/123?p=x", "Teams 会議"],
    ["https://teams.microsoft.com/l/message/19:abc/1?x=1", "Teams のメッセージ"],
    ["https://contoso.sharepoint.com/:x:/s/dev/EaBcD?e=abc", "Excel ファイル"],
    ["https://contoso.sharepoint.com/:x:/r/sites/dev/_layouts/15/Doc.aspx?sourcedoc=%7B1%7D&file=%E8%A6%8B%E7%A9%8D.xlsx&action=default", "見積.xlsx"],
    ["https://contoso.sharepoint.com/sites/dev/Shared%20Documents/%E8%A8%AD%E8%A8%88%E6%9B%B8.docx", "設計書.docx"],
    [`https://example.com/a/b/${"c".repeat(80)}`, `example.com/…/${"c".repeat(29)}…`],
  ])("%s", (url, label) => expect(shortLink(url, pageOf)).toBe(`[${label}](${url})`));
  it("読める長さの URL と、URL でないものはそのまま", () => {
    expect(shortLink("https://example.com/docs/a", pageOf)).toBeNull();
    expect(shortLink("https://", pageOf)).toBeNull();
  });
  it("かっこを含む URL でもリンクが途中で終わらない", () => {
    expect(shortLink("https://teams.microsoft.com/l/message/a(1)", pageOf)).toBe("[Teams のメッセージ](https://teams.microsoft.com/l/message/a%281%29)");
  });
});
