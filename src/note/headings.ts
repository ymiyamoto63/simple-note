import { readOkf } from "../../shared/okf";
import { fenceScanner } from "../../shared/fence";
import { stripMarks } from "./plain";

/** 本文の見出し（目次・見出しへのリンク用）。コードブロックの中の # は見出しにしない */
export type Heading = { level: number; text: string; line: number };

const headingText = (raw: string) => stripMarks(raw.replace(/\s+#+\s*$/, ""));

export function headingsOf(body: string, maxLevel = 3): Heading[] {
  const out: Heading[] = [];
  // 先頭のメタデータ（OKF）の # は、見出しではなく注釈
  const start = body.slice(0, readOkf(body)?.end ?? 0).split("\n").length - 1;
  const inFence = fenceScanner();
  body.split("\n").forEach((l, i) => {
    if (i < start || inFence(l)) return;
    const [, marks = "", raw = ""] = /^(#{1,6})\s+(.+)$/.exec(l) ?? [];
    if (marks && marks.length <= maxLevel) {
      const text = headingText(raw);
      if (text) out.push({ level: marks.length, text, line: i + 1 });
    }
  });
  return out;
}

// 以前は見出しから _ なども除いてリンクを作っていたので、比べる時は無視する
export const headingKey = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s*_`~=]+/g, "");
export const findHeading = (body: string, text: string) => headingsOf(body, 6).find((h) => headingKey(h.text) === headingKey(text)) ?? null;
