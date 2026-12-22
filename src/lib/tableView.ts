/**
 * 表の「見え方」だけを変える計算（ソート・絞り込み・集計）。本文の Markdown は一切変えない。
 * 画面に依存しないのでテストしやすいようにここに分けている。
 */

export type AggKind = "sum" | "count" | "avg" | "median" | "max" | "min" | "stddev";
export const AGG_LABEL: Record<AggKind, string> = {
  sum: "合計",
  count: "件数",
  avg: "平均",
  median: "中央値",
  max: "最大",
  min: "最小",
  stddev: "標準偏差",
};
export const AGG_ORDER: AggKind[] = ["sum", "count", "avg", "median", "max", "min", "stddev"];

/** セルの文字から書式（**太字**・`コード`・リンク）を落とす */
export const plain = (s: string) =>
  s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .trim();

export type Num = { value: number; prefix: string; suffix: string; decimals: number };

/**
 * 「1,234」「¥1,200」「1200円」「12.5%」「－３」「▲300」（会計の負号）などを数として読む。数でなければ null
 */
export function parseNum(raw: string): Num | null {
  let s = plain(raw).normalize("NFKC").replace(/\s/g, "");
  if (!s) return null;
  let neg = false;
  if (/^[▲△]/.test(s)) {
    neg = true;
    s = s.slice(1);
  }
  const m = /^([¥$€£]?)([-+−]?)([¥$€£]?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?([%％円件個人時間日分秒hmkKgG]*|万円|千円)$/.exec(s);
  if (!m || (!m[4] && !m[5])) return null;
  const int = (m[4] ?? "0").replace(/,/g, "");
  const frac = m[5] ?? "";
  let value = Number(int + frac);
  if (m[2] === "-" || m[2] === "−") value = -value;
  if (neg) value = -value;
  return { value, prefix: m[1] || m[3], suffix: m[6], decimals: frac ? frac.length - 1 : 0 };
}

export type ColInfo = { numeric: boolean; prefix: string; suffix: string; decimals: number };

/** 空でないセルの6割以上が数なら数の列とみなす */
export function columnInfo(rows: string[][], col: number): ColInfo {
  let filled = 0;
  let nums = 0;
  let prefix = "";
  let suffix = "";
  let decimals = 0;
  for (const r of rows) {
    const c = r[col] ?? "";
    if (!plain(c)) continue;
    filled++;
    const n = parseNum(c);
    if (n) {
      if (!nums) {
        prefix = n.prefix;
        suffix = n.suffix;
      }
      decimals = Math.max(decimals, n.decimals);
      nums++;
    }
  }
  return { numeric: nums > 0 && nums >= filled * 0.6, prefix, suffix, decimals };
}

const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

/** 並べ替え。数の列は数として、それ以外は日本語の辞書順（「2」<「10」）。空のセルは常に最後 */
export function sortRows<T extends { cells: string[] }>(rows: T[], col: number, dir: 1 | -1, numeric: boolean): T[] {
  const key = (r: T) => {
    const t = plain(r.cells[col] ?? "");
    if (!t) return null;
    if (numeric) return parseNum(t)?.value ?? null;
    return t;
  };
  return rows
    .map((r, i) => ({ r, i, k: key(r) }))
    .sort((a, b) => {
      if (a.k === null || b.k === null) return a.k === b.k ? a.i - b.i : a.k === null ? 1 : -1;
      const c = typeof a.k === "number" && typeof b.k === "number" ? a.k - b.k : collator.compare(String(a.k), String(b.k));
      return c ? c * dir : a.i - b.i;
    })
    .map((x) => x.r);
}

/**
 * 絞り込みの書き方（空白区切りで、すべてに当てはまる行だけ残す）
 *   りんご          どこかの列に「りんご」を含む
 *   -りんご         どの列にも含まない
 *   担当:佐藤        「担当」列に「佐藤」を含む（列名は前方一致）
 *   金額>1000  金額<=50  状態=完了   比較（数の列は数で比べる。= は完全一致）
 */
export type Cond = { col: number | null; op: ":" | "=" | "!=" | ">" | ">=" | "<" | "<="; value: string; not: boolean };

const fold = (s: string) => s.normalize("NFKC").toLowerCase();

export function parseFilter(q: string, header: string[]): Cond[] {
  const heads = header.map((h) => fold(plain(h)));
  const out: Cond[] = [];
  for (let tok of q.normalize("NFKC").trim().split(/\s+/)) {
    if (!tok) continue;
    let not = false;
    if (tok.startsWith("-") && tok.length > 1 && !/^-\d/.test(tok)) {
      not = true;
      tok = tok.slice(1);
    }
    const m = /^([^:=<>!]+?)(!=|>=|<=|:|=|>|<)(.*)$/.exec(tok);
    if (m) {
      const name = fold(m[1]);
      const col = heads.findIndex((h) => h === name) >= 0 ? heads.findIndex((h) => h === name) : heads.findIndex((h) => h.startsWith(name));
      if (col >= 0) {
        out.push({ col, op: m[2] as Cond["op"], value: m[3], not });
        continue;
      }
    }
    out.push({ col: null, op: ":", value: tok, not });
  }
  return out;
}

function test(cell: string, c: Cond): boolean {
  const t = fold(plain(cell));
  const v = fold(c.value);
  if (c.op === ":") return t.includes(v);
  const a = parseNum(cell);
  const b = parseNum(c.value);
  if (c.op === "=" || c.op === "!=") {
    const eq = a && b ? a.value === b.value : t === v;
    return c.op === "=" ? eq : !eq;
  }
  if (a && b) {
    if (c.op === ">") return a.value > b.value;
    if (c.op === ">=") return a.value >= b.value;
    if (c.op === "<") return a.value < b.value;
    return a.value <= b.value;
  }
  const cmp = collator.compare(t, v);
  if (!t) return false;
  return c.op === ">" ? cmp > 0 : c.op === ">=" ? cmp >= 0 : c.op === "<" ? cmp < 0 : cmp <= 0;
}

export function filterRows<T extends { cells: string[] }>(rows: T[], conds: Cond[]): T[] {
  if (!conds.length) return rows;
  return rows.filter((r) =>
    conds.every((c) => {
      const hit = c.col === null ? r.cells.some((cell) => test(cell, c)) : test(r.cells[c.col] ?? "", c);
      return c.not ? !hit : hit;
    }),
  );
}

function aggregateValues(vals: number[], kind: AggKind): number | null {
  if (kind === "count") return vals.length;
  if (!vals.length) return null;
  if (kind === "sum") return vals.reduce((a, b) => a + b, 0);
  if (kind === "avg") return vals.reduce((a, b) => a + b, 0) / vals.length;
  if (kind === "max") return Math.max(...vals);
  if (kind === "min") return Math.min(...vals);
  if (kind === "median") {
    const sorted = [...vals].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  return Math.sqrt(vals.reduce((sum, value) => sum + (value - avg) ** 2, 0) / vals.length);
}

export function aggregate(rows: string[][], col: number, kind: AggKind): number | null {
  const vals = rows.map((r) => parseNum(r[col] ?? "")?.value).filter((v): v is number => v !== undefined);
  return aggregateValues(vals, kind);
}

/** 行内の数値セルを集計する。単位が混在する場合は書式から単位を外す。 */
export function aggregateAcross(cells: string[], columns: number[], kind: AggKind): { value: number | null; info: ColInfo } {
  const nums = columns.map((col) => parseNum(cells[col] ?? "")).filter((n): n is Num => n !== null);
  const first = nums[0];
  const samePrefix = first && nums.every((n) => n.prefix === first.prefix);
  const sameSuffix = first && nums.every((n) => n.suffix === first.suffix);
  return {
    value: aggregateValues(nums.map((n) => n.value), kind),
    info: {
      numeric: nums.length > 0,
      prefix: samePrefix ? first.prefix : "",
      suffix: sameSuffix ? first.suffix : "",
      decimals: nums.reduce((max, n) => Math.max(max, n.decimals), 0),
    },
  };
}

export function formatNum(v: number, info: ColInfo, kind: AggKind) {
  if (kind === "count") return v.toLocaleString("ja-JP");
  const digits = kind === "avg" || kind === "median" || kind === "stddev" ? Math.min(Math.max(info.decimals, 1), 2) : info.decimals;
  const s = v.toLocaleString("ja-JP", { maximumFractionDigits: digits, minimumFractionDigits: kind === "avg" ? 0 : info.decimals });
  return `${info.prefix}${s}${info.suffix}`;
}
