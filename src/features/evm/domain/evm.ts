import { daysLeft, dayOf } from "../../../../shared/due";
import { dayOff } from "../../../../shared/holiday";
import { dayKey } from "../../../note/calendar";
import { addDays, clean, isUnder, numberDepth, readProgress, readSpan, scheduleColumns, type ScheduleColumns } from "../../schedule/domain/schedule";
import { type Num, parseNum, plain } from "../../tables/domain/tableView";
import { daysIn, rateFor, type Rates, type Unit } from "./rates";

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
const addSums = (list: Sums[]): Sums => list.reduce((a, b) => ({ bac: a.bac + b.bac, pv: a.pv + b.pv, ev: a.ev + b.ev, ac: a.ac + b.ac }), ZERO);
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

/** 実績表に、その人が入れた時間 */
export type Logged = { who: string; hours: number };

export type Issue = "badEffort" | "badProgress" | "noDate" | "badDate" | "badActualDate" | "notDone" | "noPlan" | "both" | "noProgress" | "handActual" | "handUsed" | "noRate" | "standard";
export const ISSUE_TEXT: Record<Issue, string> = {
  badEffort: "工数を数として読めません（0 として計算）",
  badProgress: "進捗を読めません（0% として計算）",
  noDate: "日付が無いので、PV に入れていません",
  badDate: "日付を読めないか、終了が開始より前なので、PV に入れていません",
  badActualDate: "実績の日付を読めないか、終了が開始より前です（指標には影響しません）",
  notDone: "実績終了があるのに、進捗が 100% ではありません（進捗のとおりに計算）",
  noPlan: "計画工数が無いのに、実績工数があります",
  both: "下の作業をまとめる行なので、書いてある日付・計画工数・進捗は使っていません（下の作業から出しています。消してかまいません）",
  noProgress: "実績工数があるのに、進捗が空です（0% として計算）",
  handActual: "表に手で書いてある実績工数は使っていません（各人の実績表の合計を使っています）",
  handUsed: "実績表の入力がまだ無いので、表に手で書いてある実績工数で計算しています",
  noRate: "単価が分からないので、金額に入れていません（担当は1行に1人）",
  standard: "ランクが決まっていないので、標準単価で計算しています",
};
/** 表に手で書いた実績工数が残っている。使っていても、いなくても、まとめて消せる */
export const isHandIssue = (i: Issue) => i === "handActual" || i === "handUsed";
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
  /** 作業の、計画の期間。無いか読めなければ null */
  span: { from: Date; to: Date } | null;
  /** 各人の実績表から集めた時間。入力した人がいなければ null */
  logged: Logged[] | null;
  /** 担当。空なら、上のまとめの行から引き継ぐ */
  who: string;
  /** 担当を引き継いだ、まとめの行の名前。自分の行に書いてあるか、だれもいなければ空 */
  whoFrom: string;
  /** まとめの行だけ。下の作業の数と期間、下に作業を足す時の場所と番号 */
  group: Group | null;
  /** 上にあるまとめの行。遠い方から */
  parents: number[];
  issues: Issue[];
};
type Group = {
  count: number;
  start: Date | null;
  end: Date | null;
  doneStart: Date | null;
  /** 下の作業が全部終わった時だけ */
  doneEnd: Date | null;
  /** この下に作業を足せる所。さらに下のまとめの行にだけ作業がある時は null。row は、この行の後ろに足す */
  add: { row: number; no: string } | null;
};

const offCache = new Map<number, boolean>();
export function isOff(d: Date) {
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
/** 表の単位の工数として読めるか */
export const isEffort = (n: Num, unit: Unit) => n.value >= 0 && SUFFIX[unit].test(n.suffix);

const at = (row: string[], c: number) => (c < 0 ? "" : plain(row[c] ?? "").trim());

/** 行の親子。under は、その行がまとめている行の番号 */
function outline(rows: string[][], col: EvmColumns) {
  const read = rows.map((row) => {
    const no = at(row, col.no).normalize("NFKC").replace(/\.$/, "");
    const dated = [col.start, col.end, col.doneStart, col.doneEnd].some((c) => at(row, c));
    return { no, dated, hasEffort: !!at(row, col.plan) || !!at(row, col.actual), name: at(row, col.name) || no };
  });
  const isHead = (i: number) => {
    const r = read[i];
    return !!r && !!r.name && !r.dated && !r.hasEffort;
  };
  // 番号（1 → 1.1）でまとめる。無ければ次の見出しまで
  const under = read.map((r, i) => {
    if (numberDepth(r.no) !== null) return read.flatMap((x, j) => (isUnder(r.no, x.no) ? [j] : []));
    if (!isHead(i)) return [];
    const out: number[] = [];
    for (let j = i + 1; j < read.length && !isHead(j); j++) out.push(j);
    return out;
  });
  const parents = read.map((_r, i) => under.flatMap((u, j) => (u.includes(i) ? [j] : [])).sort((a, b) => (under[b]?.length ?? 0) - (under[a]?.length ?? 0)));
  // 担当が空なら、一番近い、担当のあるまとめの行から
  const owners = rows.map((row, i) => {
    if (at(row, col.who)) return { who: row[col.who] ?? "", from: "" };
    const j = parents[i]?.filter((p) => at(rows[p] ?? [], col.who)).at(-1);
    return j === undefined ? { who: "", from: "" } : { who: rows[j]?.[col.who] ?? "", from: read[j]?.name ?? "" };
  });
  return { read, under, parents, owners };
}

/** まとめの行では下の作業から出すので、入れても使わない列 */
export const autoColumns = (col: EvmColumns) => [col.start, col.end, col.doneStart, col.doneEnd, col.plan, col.actual, col.progress].filter((c) => c >= 0);

const edge = (days: (Date | null)[], last: boolean) => days.reduce((a, d) => (!a || (d && (last ? d > a : d < a)) ? d : a), null);

function groupOf(i: number, rows: string[][], col: EvmColumns, { read, under, parents }: ReturnType<typeof outline>, now: Date): Group {
  const members = (under[i] ?? []).filter((j) => read[j]?.name);
  const leaves = members.filter((j) => !under[j]?.length);
  const spans = (a: number, b: number, wrap: boolean) => leaves.map((j) => readSpan(at(rows[j] ?? [], a), at(rows[j] ?? [], b), now, wrap));
  const plan = spans(col.start, col.end, true).filter((s) => !s.bad);
  const done = spans(col.doneStart, col.doneEnd, false);
  const good = done.filter((s) => !s.bad);
  const children = members.filter((j) => parents[j]?.at(-1) === i);
  const no = read[i]?.no ?? "";
  // 今ある番号の続き（1.1、1.2 の次は 1.3）
  const last = Math.max(0, ...children.map((j) => Number(/\d+$/.exec(read[j]?.no ?? "")?.[0] ?? 0)));
  const mark = children.some((j) => read[j]?.no.startsWith(`${no}-`)) ? "-" : ".";
  return {
    count: leaves.length,
    start: edge(plan.map((s) => s.from ?? s.to), false),
    end: edge(plan.map((s) => s.to ?? s.from), true),
    doneStart: edge(good.map((s) => s.from ?? s.to), false),
    doneEnd: done.length && done.every((s) => s.to && !s.bad) ? edge(done.map((s) => s.to), true) : null,
    add: children.some((j) => !under[j]?.length) ? { row: Math.max(...members), no: numberDepth(no) === null ? "" : `${no}${mark}${last + 1}` } : null,
  };
}

/** 時間を入れられる行（下の作業をまとめる行と、空の行を除く）。path は上の段からの名前、who は引き継いだ物も含む担当 */
export function leavesOf(rows: string[][], col: EvmColumns): { row: number; path: string[]; who: string }[] {
  const { read, under, owners } = outline(rows, col);
  return read.flatMap((r, i) => (r.name && !under[i]?.length ? [{ row: i, path: [...read.flatMap((g, j) => (under[j]?.includes(i) ? [g.name] : [])), r.name], who: owners[i]?.who ?? "" }] : []));
}

/** rows は表の中身の行。返す配列も同じ並び。logged は、行 → 各人の実績表の時間 */
export function readEvm(rows: string[][], col: EvmColumns, basis: Date, rates: Rates, now = new Date(), logged: Map<number, Logged[]> = new Map()): EvmRow[] {
  const lines = outline(rows, col);
  const { read: heads, under, parents, owners } = lines;
  const read = rows.map((row, i) => {
    const issues: Issue[] = [];
    const effort = (c: number) => {
      const text = at(row, c);
      if (!text) return null;
      const n = parseNum(text);
      if (n && isEffort(n, col.unit)) return n.value;
      issues.push("badEffort");
      return null;
    };
    const [plan, actual] = [effort(col.plan), effort(col.actual)];
    const { dated = false, hasEffort = false, name = "" } = heads[i] ?? {};
    return { row, plan, actual, issues, dated, hasEffort, name };
  });

  const out = read.map((r, i): EvmRow => {
    const { issues } = r;
    const log = logged.get(i) ?? null;
    const { who, from: whoFrom } = owners[i] ?? { who: "", from: "" };
    const base = { name: r.name || "（名前なし）", issues, logged: log, who, whoFrom, span: null, group: null, parents: parents[i] ?? [] };
    if (under[i]?.length) {
      issues.splice(0, issues.length, ...(autoColumns(col).some((c) => c !== col.actual && at(r.row, c)) ? (["both"] as const) : []), ...(at(r.row, col.actual) ? (["handActual"] as const) : []));
      return { ...base, group: groupOf(i, rows, col, lines, now), kind: "group", effort: ZERO, money: null };
    }
    if (!r.dated && !r.hasEffort && !log) return { ...base, kind: null, effort: ZERO, money: null };
    const span = readSpan(at(r.row, col.start), at(r.row, col.end), now);
    const plan = r.plan ?? 0;
    const hours = (log ?? []).reduce((n, x) => n + x.hours, 0);
    const perHour = daysIn("人時", rates) / daysIn(col.unit, rates);
    const ac = log ? hours * perHour : (r.actual ?? 0);
    if (at(r.row, col.actual)) issues.push(log ? "handActual" : "handUsed");
    const cell = at(r.row, col.progress);
    const progress = readProgress(cell);
    if (cell && progress === null) issues.push("badProgress");
    if (!cell && ac > 0) issues.push("noProgress");
    if (ac > 0 && !plan && !issues.includes("badEffort")) issues.push("noPlan");
    const from = span.from ?? span.to;
    const to = span.to ?? span.from;
    if (plan && span.bad) issues.push("badDate");
    else if (plan && !from) issues.push("noDate");
    if (readSpan(at(r.row, col.doneStart), at(r.row, col.doneEnd), now, false).bad) issues.push("badActualDate");
    else if (at(r.row, col.doneEnd) && (progress ?? 0) < 100) issues.push("notDone");
    const effort: Sums = { bac: plan, pv: !span.bad && from && to ? plan * plannedShare(from, to, basis) : 0, ev: (plan * (progress ?? 0)) / 100, ac };
    let money: Sums | null = ZERO;
    if (plan || ac) {
      const rate = rateFor(who, col.unit, rates);
      // 実績は、担当ではなく、時間を入れた人の単価で
      const spent = log?.map((x) => ({ rate: rateFor(x.who, "人時", rates), hours: x.hours }));
      const used = [...(plan || !spent ? [rate] : []), ...(spent ?? []).map((x) => x.rate)];
      if (used.some((x) => !x)) {
        issues.push("noRate");
        money = null;
      } else {
        if (used.some((x) => x?.standard)) issues.push("standard");
        money = scale(effort, rate?.yen ?? 0);
        if (spent) money.ac = spent.reduce((n, x) => n + x.hours * (x.rate?.yen ?? 0), 0);
      }
    }
    return { ...base, kind: "task", span: !span.bad && from && to ? { from, to } : null, effort, money };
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
    ["No", "作業", "担当", "計画開始", "計画終了", "実績開始", "実績終了", "計画工数(人時)", "実績工数(人時)", "進捗"],
    ["---", "---", "---", "---", "---", "---", "---", "---:", "---:", "---:"],
    ["1", "設計", "", "", "", "", "", "", "", ""],
    ["1.1", "要件定義", "", day(0), day(6), "", "", "35", "", "0%"],
    ["1.2", "基本設計", "", day(7), day(16), "", "", "56", "", "0%"],
    ["2", "開発", "", "", "", "", "", "", "", ""],
    ["2.1", "実装", "", day(17), day(38), "", "", "105", "", "0%"],
    ["2.2", "テスト", "", day(39), day(48), "", "", "56", "", "0%"],
  ];
  return rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
}
