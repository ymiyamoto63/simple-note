import type { Page } from "../../shared/types";

/** 貼った URL を、本文に置く短いリンクにする。短いままで読める URL は null（そのまま貼る） */

const OFFICE: Record<string, string> = { w: "Word ファイル", x: "Excel ファイル", p: "PowerPoint ファイル", b: "PDF ファイル", v: "動画", f: "フォルダー", o: "OneNote" };
/** これより長い URL は、表示だけ縮める（2行に折り返す手前） */
const LONG = 80;

/** [ ] が入ると、リンクの表示名がそこで終わってしまう */
export const labelOf = (s: string) => s.replace(/[[\]\\`*<>|]/g, "").replace(/\s+/g, " ").trim();
/** かっこの付いた URL は、リンクがそこで終わってしまう */
export const linkTo = (label: string, url: string) => `[${label}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/</g, "%3C").replace(/>/g, "%3E")})`;

const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function shortLink(text: string, pageOf: (id: string) => Pick<Page, "title"> | undefined): string | null {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  // このアプリのページ。社内では同じサーバーを名前でも IP でも開けるので、ホスト名ではなくページの ID で見分ける
  const id = /^\/p\/([0-9A-HJKMNP-TV-Z]{26})$/i.exec(u.pathname)?.[1];
  const page = id && pageOf(id);
  if (page) return linkTo(labelOf(page.title) || "無題", `/p/${id}${u.hash}`);

  const parts = u.pathname.split("/").filter(Boolean);
  const last = labelOf(decoded(parts.at(-1) ?? ""));
  const file = /\.[a-z][a-z0-9]{1,4}$/i.test(last) && last.length <= 60 ? last : "";
  if (/(^|\.)teams\.(microsoft\.com|live\.com|cloud\.microsoft)$/.test(u.hostname)) {
    const kind = parts[0] === "l" ? parts[1] : parts[0];
    const label = kind === "meetup-join" || kind === "meet" ? "Teams 会議" : kind === "message" ? "Teams のメッセージ" : kind === "channel" || kind === "team" ? "Teams のチャネル" : kind === "chat" ? "Teams のチャット" : "Teams";
    return linkTo(label, text);
  }
  if (u.hostname.endsWith(".sharepoint.com")) {
    // …/:x:/s/開発/EaBc… の :x: がファイルの種類。Doc.aspx?…&file=見積.xlsx の形もある
    const named = labelOf(u.searchParams.get("file") ?? "") || (/\.aspx$/i.test(file) ? "" : file);
    const kind = /^:(\w):$/.exec(parts[0] ?? "")?.[1];
    return linkTo(named || (kind && OFFICE[kind]) || "SharePoint", text);
  }
  if (text.length <= LONG) return null;
  const tail = last.length > 30 ? `${[...last].slice(0, 29).join("")}…` : last;
  return linkTo(u.host + (parts.length > 1 ? "/…/" : "/") + (tail || "…"), text);
}
