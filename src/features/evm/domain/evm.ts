import { daysLeft, dayOf } from "../../../../shared/due";
import { dayOff } from "../../../../shared/holiday";
import { dayKey } from "../../../note/calendar";
import { addDays, clean, isUnder, numberDepth, readProgress, readSpan, scheduleColumns, type ScheduleColumns } from "../../schedule/domain/schedule";
import { parseNum, plain } from "../../tables/domain/tableView";
import { rateFor, type Rates, type Unit } from "./rates";

/**
 * 工数管理表。予定表の列に「計画工数」「実績工数」「進捗」がそろった表から、EVM の指標を出す。本文は変えない。
 * 指標の意味と計算は metrics を見る。
 */
export type EvmColumns = ScheduleColumns & { plan: number; actual: number; unit: Unit; /** 計画と実績で単位が違う */ mixed: boolean };

const unitOf = (head: string): Unit | null => (/人月/.test(head) ? "人月" : /人時|時間|\(h\)/.test(head) ? "人時" : /人日|\(日\)/.test(head) ? "人日" : null);

export function evmColumns(header: string[]): EvmColumns | null {
  const col = scheduleColumns(header);
  if (!col || col.progress < 0) return null;
  const heads = header.map(clean);
  const plan = heads.findIndex((h) => /^(計画|予定|見積(もり|り)?)工数/.test(h));
  const actual = heads.findIndex((h) => /^実績?工数/.test(h));
  if (plan < 0 || actual < 0) return null;
  const [a, b] = [unitOf(heads[plan] ?? ""), unitOf(heads[actual] ?? "")];
  return { ...col, plan, actual, unit: a ?? b ?? "人日", mixed: !!a && !!b && a !== b };
}

export type Sums = { bac: number; pv: number; ev: number; ac: number };
const ZERO: Sums = { bac: 0, pv: 0, ev: 0, ac: 0 };
export const addSums = (list: Sums[]): Sums => list.reduce((a, b) => ({ bac: a.bac + b.bac, pv: a.pv + b.pv, ev: a.ev + b.ev, ac: a.ac + b.ac }), ZERO);
const scale = (s: Sums, by: number): Sums => ({ bac: s.bac * by, pv: s.pv * by, ev: s.ev * by, ac: s.ac * by });

/** 割る数が 0 で出せない指標は null */
export type Metrics = Sums & { sv: number; cv: number; spi: number | null; cpi: number | null; eac: number | null; etc: number | null; vac: number | null; tcpi: number | null; done: number | null };
export function metrics(s: Sums): Metrics {
  const over = (a: number, b: number) => (b > 0 ? a / b : null);
  const cpi = over(s.ev, s.ac);
  const eac = cpi ? s.bac / cpi : null;
  return {
    ...s,
    sv: s.ev - s.pv,
    cv: s.ev - s.ac,
    spi: over(s.ev, s.pv),
    cpi,
    eac,
    etc: eac === null ? null : eac - s.ac,
    vac: eac === null ? null : s.bac - eac,
    tcpi: over(s.bac - s.ev, s.bac - s.ac),
    done: over(s.ev, s.bac),
  };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
/** SPI・CPI の良し悪し。画面に出す小数2桁の値で決める */
export const levelOf = (index: number | null): "" | "warn" | "bad" => (index === null || round2(index) >= 1 ? "" : round2(index) >= 0.9 ? "warn" : "bad");

export type Issue = "badEffort" | "badProgress" | "noDate" | "badDate" | "badActualDate" | "notDone" | "noPlan" | "both" | "noProgress" | "noRate" | "standard";
export const ISSUE_TEXT: Record<Issue, string> = {
  badEffort: "工数を数として読めません（0 として計算）",
  badProgress: "進捗を読めません（0% として計算）",
  noDate: "日付が無いので、PV に入れていません",
  badDate: "日付を読めないか、終了が開始より前なので、PV に入れていません",
  badActualDate: "実績の日付を読めないか、終了が開始より前です（指標には影響しません）",
  notDone: "実績終了があるのに、進捗が 100% ではありません（進捗のとおりに計算）",
  noPlan: "計画工数が無いのに、実績工数があります",
  both: "下の作業にも工数があるので、この行の工数は数えていません",
  noProgress: "実績工数があるのに、進捗が空です（0% として計算）",
  noRate: "単価が分からないので、金額に入れていません（担当は1行に1人）",
  standard: "ランクが決まっていないので、標準単価で計算しています",
};
/** 金額で見ている時だけ知らせる物 */
export const isMoneyIssue = (i: Issue) => i === "noRate" || i === "standard";

export type EvmRow = {
  /** task は作業。group は下の作業をまとめる行。どちらでもなければ null */
  kind: "task" | "group" | null;
  name: string;
  /** 工数。group は下の作業の合計 */
  effort: Sums;
  /** 金額（円）。単価が分からなければ null。group は、分かった分の合計 */
  money: Sums | null;
  issues: Issue[];
};

const offCache = new Map<number, boolean>();
function isOff(d: Date) {
  const key = +d;
  let off = offCache.get(key);
  if (off === undefined) offCache.set(key, (off = dayOff(d) !== null));
  return off;
}
/** from から to まで（両方の日を含む）の営業日の数 */
function workdays(from: Date, to: Date) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isOff(d)) n++;
  return n;
}

const LONG = 3660;
/** 計画のうち、基準日の終わりまでに済んでいるはずの割合。営業日で等分する */
export function plannedShare(from: Date, to: Date, basis: Date): number {
  if (basis < from) return 0;
  if (basis >= to) return 1;
  const days = daysLeft(to, from) + 1;
  const total = days > LONG ? 0 : workdays(from, to);
  // 休みの日だけの作業と、年の書き間違いのような長すぎる期間は、暦の日数で割る
  return total ? workdays(from, basis) / total : (daysLeft(basis, from) + 1) / days;
}

const SUFFIX: Record<Unit, RegExp> = { 人日: /^(人?日)?$/, 人時: /^(人時|時間?|h)?$/, 人月: /^(人月)?$/ };

/** rows は表の中身の行。返す配列も同じ並び */
export function readEvm(rows: string[][], col: EvmColumns, basis: Date, rates: Rates, now = new Date()): EvmRow[] {
  const at = (row: string[], c: number) => (c < 0 ? "" : plain(row[c] ?? "").trim());
  const read = rows.map((row) => {
    const issues: Issue[] = [];
    const effort = (c: number) => {
      const text = at(row, c);
      if (!text) return null;
      const n = parseNum(text);
      if (n && n.value >= 0 && SUFFIX[col.unit].test(n.suffix)) return n.value;
      issues.push("badEffort");
      return null;
    };
    const [plan, actual] = [effort(col.plan), effort(col.actual)];
    const [a, b] = [at(row, col.start), at(row, col.end)];
    const [doneA, doneB] = [at(row, col.doneStart), at(row, col.doneEnd)];
    const no = at(row, col.no).normalize("NFKC").replace(/\.$/, "");
    return { row, no, plan, actual, a, b, doneA, doneB, dated: !!(a || b || doneA || doneB), issues, hasEffort: plan !== null || actual !== null || issues.length > 0, name: at(row, col.name) || no };
  });

  const isHead = (i: number) => {
    const r = read[i];
    return !!r && !!r.name && !r.dated && !r.hasEffort;
  };
  /** その行がまとめている作業の番号。番号（1 → 1.1）か、無ければ次の見出しまで */
  const under = read.map((r, i) => {
    if (numberDepth(r.no) !== null) return read.flatMap((x, j) => (isUnder(r.no, x.no) ? [j] : []));
    if (!isHead(i)) return [];
    const out: number[] = [];
    for (let j = i + 1; j < read.length && !isHead(j); j++) out.push(j);
    return out;
  });

  const out = read.map((r, i): EvmRow => {
    const { issues } = r;
    const base = { name: r.name || "（名前なし）", issues };
    if (under[i]?.length) {
      if (r.hasEffort) issues.splice(0, issues.length, "both");
      return { ...base, kind: "group", effort: ZERO, money: null };
    }
    if (!r.dated && !r.hasEffort) return { ...base, kind: null, effort: ZERO, money: null };
    const span = readSpan(r.a, r.b, now);
    const plan = r.plan ?? 0;
    const ac = r.actual ?? 0;
    const cell = at(r.row, col.progress);
    const progress = readProgress(cell);
    if (cell && progress === null) issues.push("badProgress");
    if (!cell && ac > 0) issues.push("noProgress");
    if (ac > 0 && !plan && !issues.includes("badEffort")) issues.push("noPlan");
    const from = span.from ?? span.to;
    const to = span.to ?? span.from;
    if (plan && span.bad) issues.push("badDate");
    else if (plan && !from) issues.push("noDate");
    if (readSpan(r.doneA, r.doneB, now, false).bad) issues.push("badActualDate");
    else if (r.doneB && (progress ?? 0) < 100) issues.push("notDone");
    const effort: Sums = { bac: plan, pv: !span.bad && from && to ? plan * plannedShare(from, to, basis) : 0, ev: (plan * (progress ?? 0)) / 100, ac };
    let money: Sums | null = ZERO;
    if (plan || ac) {
      const rate = rateFor(r.row[col.who] ?? "", col.unit, rates);
      if (!rate) issues.push("noRate");
      else if (rate.standard) issues.push("standard");
      money = rate && scale(effort, rate.yen);
    }
    return { ...base, kind: "task", effort, money };
  });
  return out.map((r, i) => {
    if (r.kind !== "group") return r;
    const tasks = (under[i] ?? []).flatMap((j) => (out[j]?.kind === "task" ? [out[j]] : []));
    return { ...r, effort: addSums(tasks.map((t) => t.effort)), money: addSums(tasks.flatMap((t) => t.money ?? [])) };
  });
}

/** 作業だけの合計。まとめる行は二重に数えない */
export const totalOf = (rows: EvmRow[], money: boolean): Sums => addSums(rows.flatMap((r) => (r.kind === "task" ? ((money ? r.money : r.effort) ?? []) : [])));

/** 表の上の「基準日：2026-12-25」の行。その日付の文字を返す */
export const basisText = (line: string): string | null => /^\s*(?:[-*+]\s+)?基準日\s*[:：]\s*(\S.*)$/.exec(plain(line))?.[1]?.trim() ?? null;
/** 基準日。書いていないか、読めなければ今日 */
export function basisOf(text: string | null, now = new Date()): { day: Date; bad: boolean } {
  const day = text === null ? null : dayOf(text, now);
  return { day: day ?? new Date(now.getFullYear(), now.getMonth(), now.getDate()), bad: text !== null && !day };
}

/** 工数管理表のひな形。今日から始まる */
export function evmTable(now = new Date()) {
  const day = (n: number) => dayKey(addDays(now, n));
  const rows = [
    ["No", "作業", "担当", "計画開始", "計画終了", "実績開始", "実績終了", "計画工数(人日)", "実績工数(人日)", "進捗"],
    ["---", "---", "---", "---", "---", "---", "---", "---:", "---:", "---:"],
    ["1", "設計", "", "", "", "", "", "", "", ""],
    ["1.1", "要件定義", "", day(0), day(6), "", "", "5", "", "0%"],
    ["1.2", "基本設計", "", day(7), day(16), "", "", "8", "", "0%"],
    ["2", "開発", "", "", "", "", "", "", "", ""],
    ["2.1", "実装", "", day(17), day(38), "", "", "15", "", "0%"],
    ["2.2", "テスト", "", day(39), day(48), "", "", "8", "", "0%"],
  ];
  return rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
}
