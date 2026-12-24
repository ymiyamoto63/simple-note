import { readOkf } from "../../shared/okf";
import { headingsOf, findHeading } from "./headings";
import { isBlankNote } from "./newNote";

/** ページの中身（先頭のメタデータと作成日時の行は除く）。heading があれば、その見出しから次の同じ段の見出しまで。無ければ null */
export function sectionOf(body: string, heading = ""): string | null {
  const lines = body.split("\n");
  if (heading) {
    const h = findHeading(body, heading);
    if (!h) return null;
    const end = headingsOf(body, h.level).find((x) => x.line > h.line)?.line ?? lines.length + 1;
    return lines.slice(h.line, end - 1).join("\n").trim();
  }
  const rest = body.slice(readOkf(body)?.end ?? 0).split("\n");
  if (rest[0]?.trim() && isBlankNote(rest[0])) rest.shift();
  return rest.join("\n").trim();
}

/** 差し込みの行。ほかの Markdown アプリでは、ただのリンクとして読める */
export const EMBED_LABEL = "差し込み：";
const EMBED = /^\[差し込み[：:]([^\]\n]*)\]\(\/p\/(\w+)(?:#([^)\s]*))?\)\s*$/;
export type Embed = { id: string; heading: string; label: string };
export function readEmbed(text: string): Embed | null {
  const m = EMBED.exec(text);
  if (!m) return null;
  let heading = m[3] ?? "";
  try {
    heading = decodeURIComponent(heading);
  } catch {
    /* そのまま */
  }
  return { id: m[2] ?? "", heading, label: m[1] ?? "" };
}
export const embedText = (id: string, title: string, heading = "") =>
  `[${EMBED_LABEL}${(title || "無題").replace(/[[\]]/g, "")}](/p/${id}${heading ? `#${encodeURIComponent(heading).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))}` : ""})`;
