import { cellToText } from "../../tables/domain/table";
import { parseNum, plain } from "../../tables/domain/tableView";
import { isEffort, round2 } from "./evm";
import { daysIn, type Rates } from "./rates";
import { evmTables, matcher, workItems } from "./timesheet";

/** 過去の基準日の、その日の終わりの本文。none は、まだページが無かった日。failed は、サーバーから取り出せなかった時 */
export type Past = { state: "ok"; body: string } | { state: "none" | "loading" | "failed" };

function withCells(row: string[], cells: [number, string][]) {
  const next = [...row];
  for (const [c, text] of cells) {
    while (next.length <= c) next.push("");
    next[c] = text;
  }
  return next;
}

export type PastRows = {
  /** 進捗と、手で書いた実績工数を、その日の値に置き換えた行 */
  rows: string[][];
  /** その日の値にした行（0 から） */
  found: Set<number>;
  /** その日の本文に見つからず、今の値のままにした作業 */
  missing: string[];
};

/**
 * nth 番目の工数管理表の行に、過去の本文の進捗と、手で書いた実績工数を入れる。計画の日付と工数は今の値のまま。
 * 行は作業の名前で結び付ける（行を足すと番号はずれるので、番号だけでは付けない）
 */
export function pastRows(tables: ReturnType<typeof evmTables>, nth: number, past: string, rates: Rates): PastRows {
  const table = tables[nth];
  const out: PastRows = { rows: table?.rows ?? [], found: new Set(), missing: [] };
  if (!table) return out;
  const before = evmTables(past);
  const items = workItems(before);
  // 同じ名前の作業がほかの工数管理表にもある時は、同じ順番の表を先に見る
  const [near, all] = [matcher(items.filter((t) => t.table === nth)), matcher(items)];
  const rows = [...table.rows];
  for (const t of workItems(tables)) {
    if (t.table !== nth) continue;
    const was = near(t) ?? all(t);
    const from = was && before[was.table];
    const old = was && from?.rows[was.row];
    if (!old) {
      out.missing.push(t.name || t.no);
      continue;
    }
    const at = (c: number) => cellToText(old[c] ?? "");
    const n = parseNum(plain(at(from.col.actual)));
    // その後に単位が変わっていたら（人日から人時など）、今の単位に合わせる
    const times = daysIn(from.col.unit, rates) / daysIn(table.col.unit, rates);
    const actual = n && times !== 1 && isEffort(n, from.col.unit) ? String(round2(n.value * times)) : at(from.col.actual);
    rows[t.row] = withCells(table.rows[t.row] ?? [], [[table.col.progress, at(from.col.progress)], [table.col.actual, actual]]);
    out.found.add(t.row);
  }
  return { ...out, rows };
}
