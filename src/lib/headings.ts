import { readOkf } from "../../shared/okf";

/** 本文の見出し（目次・見出しへのリンク用）。コードブロックの中の # は見出しにしない */
export type Heading = { level: number; text: string; line: number };

export const headingText = (raw: string) =>
  raw
    .replace(/\s+#+\s*$/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .trim();

export function headingsOf(body: string, maxLevel = 3): Heading[] {
  const out: Heading[] = [];
  let fence: string | null = null;
  // 先頭のメタデータ（OKF）の # は、見出しではなく注釈
  const start = body.slice(0, readOkf(body)?.end ?? 0).split("\n").length - 1;
  body.split("\n").forEach((l, i) => {
    if (i < start) return;
    const f = /^\s*(`{3,}|~{3,})/.exec(l);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      return;
    }
    if (fence) return;
    const m = /^(#{1,6})\s+(.+)$/.exec(l);
    if (m && m[1].length <= maxLevel) {
      const text = headingText(m[2]);
      if (text) out.push({ level: m[1].length, text, line: i + 1 });
    }
  });
  return out;
}

const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
export const findHeading = (body: string, text: string) => headingsOf(body, 6).find((h) => fold(h.text) === fold(text)) ?? null;
