import { dayOf } from "../../../../shared/due";
import { fenceScanner } from "../../../../shared/fence";
import { dayKey } from "../../../note/calendar";
import { clean } from "../../schedule/domain/schedule";
import { isTableRule, splitRow } from "../../tables/domain/table";
import { parseNum, plain } from "../../tables/domain/tableView";
import { evmTables } from "./timesheet";
import { evmColumns, round2, type Sums } from "./evm";
import type { Unit } from "./rates";

/**
 * 推移の記録。「この時点を記録」を押した時の PV・EV・AC を、工数管理表の下の普通の表に1行ずつ残す。
 * 工数管理表には今の値しか無く、後から過去の進捗は分からないため、これだけは本文に書く。
 */
const KEYS = ["bac", "pv", "ev", "ac"] as const;
export type Entry = { day: Date; unit: Unit; effort: Sums; /** 単価の分からない行があれば null */ money: Sums | null };

const headsFor = (unit: Unit) => ["基準日", ...KEYS.map((k) => `${k.toUpperCase()}(${unit})`), ...KEYS.map((k) => `${k.toUpperCase()}(円)`)];

export type RecordColumns = { day: number; unit: string; effort: Record<keyof Sums, number>; money: Record<keyof Sums, number> };
/** 推移の記録の表なら、どの列が何か。無い列は -1 */
export function recordColumns(header: string[]): RecordColumns | null {
  const heads = header.map(clean);
  const day = heads.indexOf("基準日");
  if (day < 0) return null;
  const find = (re: string) => Object.fromEntries(KEYS.map((k) => [k, heads.findIndex((h) => new RegExp(`^${k}${re}$`).test(h))])) as Record<keyof Sums, number>;
  const effort = find("(?:\\((?:人日|人時|人月)\\))?");
  if (effort.pv < 0 || effort.ev < 0 || effort.ac < 0) return null;
  return { day, unit: /\((.+)\)/.exec(heads[effort.pv] ?? "")?.[1] ?? "", effort, money: find("\\(円\\)") };
}

/** lines の at 行目から remove 行を、insert に置き換える */
export type LineChange = { at: number; remove: number; insert: string[] };

/** end は工数管理表の最後の行。その下の記録の表に足す。同じ基準日の行があれば書き直し、表が無ければ作る */
export function recordChange(lines: string[], end: number, e: Entry): LineChange {
  const inFence = fenceScanner();
  const yen = (n: number) => Math.round(n).toLocaleString("ja-JP");
  const heads = headsFor(e.unit);
  const values = [dayKey(e.day), ...KEYS.map((k) => String(round2(e.effort[k]))), ...KEYS.map((k) => (e.money ? yen(e.money[k]) : ""))];
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  for (let i = end + 1; i < lines.length; i++) {
    if (inFence(lines[i] ?? "") || !isTableRule(lines[i + 1] ?? "")) continue;
    const header = splitRow(lines[i] ?? "");
    // 次の工数管理表の下にある記録は、そちらの物
    if (evmColumns(header)) break;
    const col = recordColumns(header);
    if (!col || col.unit !== e.unit) continue;
    const named = new Map(heads.map((h, j) => [clean(h), values[j] ?? ""]));
    const insert = [row(header.map((h) => named.get(clean(h)) ?? ""))];
    let at = i + 2;
    for (; /^\s*\|/.test(lines[at] ?? ""); at++) {
      const day = dayOf(plain(splitRow(lines[at] ?? "")[col.day] ?? ""), e.day);
      if (day && +day === +e.day) return { at, remove: 1, insert };
      if (day && day > e.day) break;
    }
    return { at, remove: 0, insert };
  }
  const rule = ["---", ...Array<string>(heads.length - 1).fill("---:")];
  return { at: end + 1, remove: 0, insert: ["", "**推移の記録**", "", row(heads), row(rule), row(values), ...(lines[end + 1]?.trim() ? [""] : [])] };
}

/** 推移の記録の表（見出しが line 行目）が、どの工数管理表の物か。すぐ上の工数管理表の、元の文字を返す */
export function recordedTable(body: string, line: number): string | null {
  const start = evmTables(body).filter((t) => t.line < line).at(-1)?.line;
  if (start === undefined) return null;
  const lines = body.split("\n");
  let end = start;
  while (/^[\s>]*\|/.test(lines[end] ?? "")) end++;
  return lines.slice(start, end).join("\n");
}

export type Point = { day: Date; pv: number; ev: number; ac: number };
/** グラフの点。日付と3つの値がそろった行だけを、日付の順に並べる */
export function pointsOf(rows: string[][], col: RecordColumns, money: boolean, now = new Date()): Point[] {
  const c = money ? col.money : col.effort;
  return rows
    .flatMap((row) => {
      const day = dayOf(plain(row[col.day] ?? ""), now);
      const [pv, ev, ac] = [c.pv, c.ev, c.ac].map((j) => parseNum(row[j] ?? "")?.value);
      return day && pv !== undefined && ev !== undefined && ac !== undefined ? [{ day, pv, ev, ac }] : [];
    })
    .sort((a, b) => +a.day - +b.day);
}
