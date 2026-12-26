import { fenceScanner } from "../../shared/fence";
import { listProgress } from "../../shared/tasks";
import { headingKey } from "./headings";

/** チェックの付いた箇条書き。行は 0 始まり */
export type CheckList = {
  /** 隠しているかを覚える名前。すぐ上の見出し＋その下の何個目か */
  key: string;
  first: number;
  to: number;
  done: number;
  total: number;
};

const QUOTE = /^\s*(?:>\s?)+/;
const CHECK = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\](?=\s|$)/;
export const DONE_KEY = "\nlist:";

/** 2つ以上のチェックがある箇条書き（進み具合を出す物と同じ） */
export function checkLists(at: (line: number) => string, count: number): CheckList[] {
  const out: CheckList[] = [];
  const seen = new Map<string, number>();
  const inFence = fenceScanner();
  let heading = "";
  let skip = -1;
  for (let i = 0; i < count; i++) {
    const l = at(i);
    if (inFence(l) || i <= skip) continue;
    const [, text] = /^#{1,6}\s+(.+)$/.exec(l) ?? [];
    if (text !== undefined) heading = headingKey(text);
    else if (l.includes("[") && CHECK.test(l.replace(QUOTE, ""))) {
      const p = listProgress(at, count, i);
      if (!p) continue;
      skip = p.to;
      if (p.total < 2) continue;
      const nth = seen.get(heading) ?? 0;
      seen.set(heading, nth + 1);
      out.push({ key: `${DONE_KEY}${heading}#${nth}`, ...p });
    }
  }
  return out;
}

/** 隠してよい行のまとまり。下に終わっていない項目がある物は、済んでいても残す */
export function doneRuns(at: (line: number) => string, list: Pick<CheckList, "first" | "to">): { from: number; to: number; count: number }[] {
  const out: { from: number; to: number; count: number }[] = [];
  const text = (i: number) => at(i).replace(QUOTE, "");
  for (let i = list.first; i <= list.to; i++) {
    const [, pad = "", mark] = CHECK.exec(text(i)) ?? [];
    if (mark === undefined || mark === " ") continue;
    let end = i;
    let count = 1;
    let left = false;
    for (let j = i + 1; j <= list.to; j++) {
      const l = text(j);
      if (!l.trim()) continue;
      if (l.length - l.trimStart().length <= pad.length) break;
      end = j;
      const child = CHECK.exec(l)?.[2];
      if (child === " ") left = true;
      else if (child !== undefined) count++;
    }
    if (left) continue;
    const last = out.at(-1);
    if (last && last.to === i - 1) {
      last.to = end;
      last.count += count;
    } else out.push({ from: i, to: end, count });
    i = end;
  }
  return out;
}
