import { headingsOf } from "./headings";
import type { Move } from "./moveItem";

/** 見出しの節（見出しから、次の同じ段か上の段の見出しの手前まで）を、中身ごと動かす。行番号は 1 始まり */

const tags = (s: string, re: RegExp) => s.match(re)?.length ?? 0;
/** トグルを途中で切ると、開閉の組が崩れる */
const whole = (lines: string[]) => {
  const s = lines.join("\n");
  return tags(s, /<details\b/gi) === tags(s, /<\/details>/gi);
};
/** 終わりの空行を分ける */
function trim(lines: string[]): [text: string[], gap: string[]] {
  let n = lines.length;
  while (n > 0 && !lines[n - 1]?.trim()) n--;
  return [lines.slice(0, n), lines.slice(n)];
}

/**
 * line にある見出しの節を、before 行目の前へ動かす（before が本文の行数＋1 なら一番下）。
 * 下の段の見出しの前を指していたら、その節を割らないよう、次の同じ段の見出しの前へずらす。動かないなら "stay"、見出しでなければ null
 */
export function moveSectionTo(body: string, line: number, before: number): Move | "stay" | null {
  const all = headingsOf(body, 6);
  const own = all.find((h) => h.line === line);
  if (!own) return null;
  const lines = body.split("\n");
  const last = lines.length + 1;
  const end = all.find((h) => h.line > line && h.level <= own.level)?.line ?? last;
  const to = before === line ? line : (all.find((h) => h.line >= before && h.level <= own.level)?.line ?? last);
  if (to >= line && to <= end) return "stay";
  const [from, until] = to < line ? [to, end] : [line, to];
  const cut = to < line ? line : end;
  const [a, b] = [lines.slice(from - 1, cut - 1), lines.slice(cut - 1, until - 1)];
  if (!whole(a) || !whole(b)) return "stay";
  // 節と節の間の空行は場所に残す。詰めて書いてある所でも、前の文と見出しはくっつけない
  const [[first, gap], [second, tail]] = [trim(a), trim(b)];
  const between = gap.length ? gap : [""];
  const next = [...second, ...between, ...first, ...tail];
  return { from: from - 1, to: until - 2, next, moved: to < line ? from - 1 : from - 1 + second.length + between.length };
}

/** 隣の同じ段の節と入れ替える。隣が無ければ "stay" */
export function swapSection(body: string, line: number, dir: -1 | 1): Move | "stay" | null {
  const all = headingsOf(body, 6);
  const at = all.findIndex((h) => h.line === line);
  const own = all[at];
  if (!own) return null;
  const near = dir < 0 ? all.slice(0, at).reverse().find((h) => h.level <= own.level) : all.slice(at + 1).find((h) => h.level <= own.level);
  if (near?.level !== own.level) return "stay";
  if (dir < 0) return moveSectionTo(body, line, near.line);
  const after = all.find((h) => h.line > near.line && h.level <= own.level)?.line ?? body.split("\n").length + 1;
  return moveSectionTo(body, line, after);
}
