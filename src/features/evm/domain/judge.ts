import { dayOf } from "../../../../shared/due";
import { fenceScanner } from "../../../../shared/fence";
import { dayKey } from "../../../note/calendar";
import { clean } from "../../schedule/domain/schedule";
import { cellToText, isTableRule, setCell, splitRow } from "../../tables/domain/table";
import { parseNum, plain } from "../../tables/domain/tableView";
import { basisOf, basisText, evmColumns, type EvmRow, type Metrics, metrics, readEvm, round2, totalOf } from "./evm";
import { pastRows } from "./past";
import type { Rates, Unit } from "./rates";
import { type Point, pointsOf, recordColumns } from "./record";
import { type TermKey, termName, termTitle } from "./terms";
import { evmTables, loggedRows, type Timesheets, workItems } from "./timesheet";

/**
 * 工数管理表の指標を、青・黄・赤で評価する。評価するのは Microsoft Copilot で、ここでは頼む文を作り、答えを読み、本文に表で残す。
 * 頼む文と答えの読み取りは対なので、片方だけ変えない。
 */
export type Level = "青" | "黄" | "赤";
export type JudgeKey = Exclude<TermKey, "bac" | "pv" | "ev" | "ac"> | "all";
export type Verdict = { level: Level; reason: string };

/** 評価する指標。BAC・PV・EV・AC はもとになる数字で、それだけでは良し悪しが無い */
export const JUDGE_KEYS: Exclude<JudgeKey, "all">[] = ["spi", "cpi", "sv", "cv", "eac", "vac", "etc", "tcpi"];
const ALL: JudgeKey[] = ["all", ...JUDGE_KEYS];
export const judgeName = (k: JudgeKey) => (k === "all" ? "総合" : k.toUpperCase());
const isRatio = (k: JudgeKey) => k === "spi" || k === "cpi" || k === "tcpi";
const valueText = (k: Exclude<JudgeKey, "all">, m: Metrics) => {
  const v = m[k];
  return v === null ? "—" : isRatio(k) ? v.toFixed(2) : String(round2(v));
};

export type Book = { title: string; basis: Date; unit: Unit; rows: EvmRow[]; dates: string[]; total: Metrics; points: Point[] };

/** 本文の nth 番目の工数管理表を、評価に渡す形で読む。basis が null なら、本文の「基準日：」か今日。past は、基準日が過ぎた日の時の、その日の本文 */
export function readBook(body: string, nth: number, basis: Date | null, page: { id: string; title: string }, rates: Rates, sheets: Timesheets, now = new Date(), past: string | null = null): Book | null {
  const lines = body.split("\n");
  const tables = evmTables(body);
  const table = tables[nth];
  if (!table) return null;
  const { col } = table;
  const written = lines.slice(0, table.line).flatMap((l) => basisText(l) ?? []).at(-1) ?? null;
  const day = basis ?? basisOf(written, now).day;
  const { rows: logged } = loggedRows(workItems(tables), sheets.byTarget.get(page.id) ?? [], nth, day);
  const rows = readEvm(past === null ? table.rows : pastRows(tables, nth, past, rates).rows, col, day, rates, now, logged);
  const dates = table.rows.map((r) => [col.start, col.end].map((c) => plain(r[c] ?? "").trim()).join("〜"));
  let points: Point[] = [];
  for (const t of below(lines, table.line)) {
    const record = recordColumns(t.header);
    if (record?.unit === col.unit) points = pointsOf(t.rows, record, false, now);
  }
  return { title: page.title, basis: day, unit: col.unit, rows, dates, total: metrics(totalOf(rows, false)), points };
}

/** 工数管理表の下にある表。次の工数管理表の下の物は、そちらの物 */
function below(lines: string[], start: number) {
  const out: { line: number; end: number; header: string[]; rows: string[][] }[] = [];
  const inFence = fenceScanner();
  let i = tableEnd(lines, start);
  for (; i < lines.length; i++) {
    if (inFence(lines[i] ?? "") || !/^\s*\|/.test(lines[i] ?? "") || !isTableRule(lines[i + 1] ?? "")) continue;
    const header = splitRow(lines[i] ?? "");
    if (evmColumns(header)) break;
    const end = tableEnd(lines, i);
    out.push({ line: i, end, header, rows: lines.slice(i + 2, end).map(splitRow) });
    i = end - 1;
  }
  return out;
}
/** 表の終わりの、次の行 */
function tableEnd(lines: string[], start: number) {
  let i = start;
  while (/^[\s>]*\|/.test(lines[i] ?? "")) i++;
  return i;
}

// ---- 頼む ----

const MAX_ROWS = 60;
const MAX_POINTS = 12;

export function judgePrompt(b: Book, note: string): string {
  const { total: m, unit } = b;
  const row = (cells: string[]) => `| ${cells.map((c) => c.replace(/\|/g, "／")).join(" | ")} |`;
  const n = (v: number | null) => (v === null ? "—" : String(round2(v)));
  const tasks = b.rows.flatMap((r, i) => (r.kind === "task" ? [{ ...r, m: metrics(r.effort), dates: b.dates[i] ?? "" }] : []));
  // 多すぎる時は、遅れと超過の大きい作業を優先する
  const shown = tasks.length > MAX_ROWS ? new Set([...tasks].sort((x, y) => Math.min(x.m.sv, x.m.cv) - Math.min(y.m.sv, y.m.cv)).slice(0, MAX_ROWS)) : null;
  const list = shown ? tasks.filter((t) => shown.has(t)) : tasks;
  const past = b.points.slice(-MAX_POINTS);
  return `次の工数管理表（EVM）の結果を、指標ごとに「青」「黄」「赤」で評価してください。

評価の意味：
- 青：順調。このまま進めてよい
- 黄：注意。原因を確かめ、様子を見る
- 赤：問題がある。すぐに対策が要る

守ること：
- 評価する指標は、総合と ${JUDGE_KEYS.map((k) => k.toUpperCase()).join("・")}。9つすべてを1行ずつ、この順で書く。
- SPI と CPI は、1.00 以上なら青、0.90 以上 1.00 未満なら黄、0.90 未満なら赤を目安にする。ほかの指標は、計画の合計（BAC）に対する大きさで考える。
- 目安だけで決めず、残りの期間、推移、一部の作業に偏っていないかも見る。目安と違う評価にした時は、その訳を理由に書く。
- 理由は、下の数字と作業名を挙げて、1〜2文で具体的に書く。総合の理由には、次にすることも1つ書く。
- 下に無いことは推測で書かない。値が「—」の指標は、分かる範囲で評価し、理由にそう書く。
- 答えは次の形の Markdown の表1つだけにする。前後の説明は書かない。評価の列には、青・黄・赤のどれか1字だけを書く。

| 指標 | 評価 | 理由 |
| --- | --- | --- |
| 総合 |  |  |
| SPI |  |  |
${note.trim() ? `\n補足：${note.trim()}\n` : ""}
工数管理表（題名：${b.title.trim() || "無題"}、基準日：${dayKey(b.basis)}、単位：${unit}）：

全体
${row(["指標", "値", "意味"])}
${row(["---", "---", "---"])}
${(["bac", "pv", "ev", "ac", ...JUDGE_KEYS] as const).map((k) => row([k.toUpperCase(), k === "bac" || k === "pv" || k === "ev" || k === "ac" ? n(m[k]) : valueText(k, m), `${termName(k)}。${termTitle(k)}`])).join("\n")}

作業ごと${shown ? `（${tasks.length}件のうち、遅れと超過の大きい${MAX_ROWS}件）` : ""}
${row(["作業", "計画の期間", "BAC", "PV", "EV", "AC", "SPI", "CPI"])}
${row(Array<string>(8).fill("---"))}
${list.map((t) => row([t.name, t.dates, n(t.m.bac), n(t.m.pv), n(t.m.ev), n(t.m.ac), valueText("spi", t.m), valueText("cpi", t.m)])).join("\n")}${
    past.length
      ? `

これまでの推移
${row(["基準日", "PV", "EV", "AC"])}
${row(Array<string>(4).fill("---"))}
${past.map((p) => row([dayKey(p.day), n(p.pv), n(p.ev), n(p.ac)])).join("\n")}`
      : ""
  }`;
}

// ---- 答えを読む ----

const LEVELS: [RegExp, Level][] = [[/^(?:青|緑|🔵|🟢)/u, "青"], [/^(?:黄|🟡)/u, "黄"], [/^(?:赤|🔴)/u, "赤"]];
function levelIn(text: string): { level: Level; rest: string } | null {
  const s = text.trim().replace(/^[「【(（]/, "");
  for (const [re, level] of LEVELS) if (re.test(s)) return { level, rest: s.replace(/^(?:[🔵🟢🟡🔴]\uFE0F?\s*)?[青緑黄赤]?(?:色|信号)?[」】)）]?\s*[。、：:，,\-–—]*\s*/u, "") };
  return null;
}
const keyIn = (text: string) => ALL.find((k) => new RegExp(`^${judgeName(k)}(?![a-z])`, "i").test(plain(text).normalize("NFKC").trim()));

/** 答えから、指標ごとの評価を取り出す。表のほか、タブ区切りと「SPI：黄。理由」の箇条書きも読む */
export function readAnswer(answer: string): Map<JudgeKey, Verdict> {
  const out = new Map<JudgeKey, Verdict>();
  for (const line of answer.split("\n")) {
    const l = line.replace(/^\s*(?:[-*+•・]|\d+[.)])\s+/, "");
    const cells = /^\s*\|/.test(l) ? splitRow(l) : l.includes("\t") ? l.split("\t") : (/^(.+?)\s*[:：]\s*(.*)$/.exec(l)?.slice(1) ?? []);
    const key = keyIn(cells[0] ?? "");
    if (!key || out.has(key)) continue;
    const rest = cells.slice(1).map((c) => cellToText(plain(c)).replace(/\s+/g, " ").trim());
    const at = rest.findIndex((c) => levelIn(c));
    const found = levelIn(rest[at] ?? "");
    if (found) out.set(key, { level: found.level, reason: [found.rest, ...rest.slice(at + 1)].filter(Boolean).join(" ") });
  }
  return out;
}

// ---- 本文に残す ----

const MARK: Record<Level, string> = { 青: "🔵 青", 黄: "🟡 黄", 赤: "🔴 赤" };
const TITLE = "**Copilot の評価**";

export type Judged = { day: Date; items: Map<JudgeKey, Verdict & { /** 評価した時の値 */ value: number | null }> };

/** 評価の表なら、列の場所と、いつの時点の評価か */
export function judgeColumns(header: string[]) {
  const heads = header.map(clean);
  const [key, level, value, reason] = [heads.indexOf("指標"), heads.findIndex((h) => /^評価\(.+\)$/.test(h)), heads.findIndex((h) => h.startsWith("値")), heads.indexOf("理由")];
  const day = dayOf(/\((.+)\)/.exec(heads[level] ?? "")?.[1] ?? "");
  return key < 0 || level < 0 || value < 0 || reason < 0 || !day ? null : { key, level, value, reason, day };
}

/** 工数管理表（見出しが start 行目）の下に残してある評価。いくつもあれば一番上（新しい物を上に足す） */
export function judgedBelow(lines: string[], start: number): Judged | null {
  for (const t of below(lines, start)) {
    const col = judgeColumns(t.header);
    if (!col) continue;
    const items: Judged["items"] = new Map();
    for (const r of t.rows) {
      const key = keyIn(r[col.key] ?? "");
      const found = levelIn(plain(r[col.level] ?? ""));
      if (key && found) items.set(key, { level: found.level, reason: cellToText(plain(r[col.reason] ?? "")), value: parseNum(r[col.value] ?? "")?.value ?? null });
    }
    return { day: col.day, items };
  }
  return null;
}

export function judgedAt(body: string, nth: number): Judged | null {
  const start = evmTables(body)[nth]?.line;
  return start === undefined ? null : judgedBelow(body.split("\n"), start);
}

/** 評価した時から数字が変わったか。書いた時に丸めた分は、変わったとみなさない */
export const isMoved = (k: Exclude<JudgeKey, "all">, then: number | null, now: number | null) => (then === null || now === null ? then !== now : Math.abs(then - now) > (isRatio(k) ? 0.0051 : 0.051));

/** nth 番目の工数管理表のすぐ下に評価の表を足す。replace なら、前の評価（一番上の物）と入れ替える */
export function putJudge(body: string, nth: number, b: Book, verdicts: Map<JudgeKey, Verdict>, replace: boolean): string | null {
  const lines = body.split("\n");
  const start = evmTables(body)[nth]?.line;
  if (start === undefined) return null;
  const cell = (s: string) => s.replace(/\\?\|/g, "\\|").replace(/\s+/g, " ").trim();
  const table = [
    `| 指標 | 評価（${dayKey(b.basis)}） | 値(${b.unit}) | 理由 |`,
    "| --- | --- | ---: | --- |",
    ...ALL.flatMap((k) => {
      const v = verdicts.get(k);
      return v ? [`| ${judgeName(k)} | ${MARK[v.level]} | ${k === "all" ? "" : valueText(k, b.total)} | ${cell(v.reason)} |`] : [];
    }),
  ];
  const old = replace ? below(lines, start).find((t) => judgeColumns(t.header)) : undefined;
  if (old) lines.splice(old.line, old.end - old.line, ...table);
  else {
    const at = tableEnd(lines, start);
    lines.splice(at, 0, "", TITLE, "", ...table, ...(lines[at]?.trim() ? [""] : []));
  }
  return lines.join("\n");
}

/** 工数の単位を直す時に、評価の表の値も掛け直す。割合の指標は変わらない */
export function scaleJudged(line: string, header: string[], times: number): string {
  const col = judgeColumns(header);
  const cells = splitRow(line);
  const key = col && keyIn(cells[col.key] ?? "");
  const n = col && parseNum(cells[col.value] ?? "");
  return col && key && n && !isRatio(key) ? setCell(line, col.value, String(round2(n.value * times))) : line;
}
