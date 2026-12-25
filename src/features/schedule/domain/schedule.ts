import { dayKey } from "../../../note/calendar";
import { dayOf, daysLeft } from "../../../../shared/due";
import { parseNum, plain } from "../../tables/domain/tableView";

/**
 * 表を予定表（横棒の図）として読む。「開始」と「終了」の列がある表が対象で、本文の Markdown は変えない。
 *   日付が両方ある行   作業（横棒）
 *   片方だけの行      マイルストーン（◆）
 *   日付の無い行      見出し。番号（1 → 1.1）か並び順で下の作業をまとめ、その期間を細い線で出す
 * 「実績開始」「実績終了」の列もあれば、計画の棒の下に実績の線を出す
 */
export type ScheduleColumns = { name: number; start: number; end: number; /** 実績の開始と終了 */ doneStart: number; doneEnd: number; who: number; progress: number; no: number };

/** 見出しの文字を、書式と全角半角の違いを除いてそろえる */
export const clean = (h: string) => plain(h).normalize("NFKC").replace(/\s/g, "").toLowerCase();
/** 番号の列か。足したり平均したりしても意味が無い */
export const isNumberColumn = (h: string) => /^(no\.?|#|id|番号|項番|wbs(番号|no\.?)?)$/.test(clean(h));

/** 予定表として見られる表なら、どの列が何か。無い列は -1 */
export function scheduleColumns(header: string[]): ScheduleColumns | null {
  const heads = header.map(clean);
  const find = (re: RegExp) => heads.findIndex((h) => re.test(h));
  // 「開始(実績)」が先に並んでいても、計画の列を選ぶ。計画の列が無ければ、それを期間とみなす
  const planned = (re: RegExp) => {
    const at = heads.findIndex((h) => re.test(h) && !/実績|実際/.test(h));
    return at < 0 ? find(re) : at;
  };
  const start = planned(/^(?:(?:計画|予定)?(?:開始|着手)|start)/);
  const end = planned(/^(?:(?:計画|予定)?終了|完了(?:予定)?日|完了予定|期限|期日|締切|〆|end|due)/);
  if (start < 0 || end < 0) return null;
  const done = (re: RegExp, plan: number) => heads.findIndex((h, i) => i !== plan && re.test(h));
  const doneStart = done(/^実[績際]の?(?:開始|着手)|^(?:開始|着手)日?\(?実[績際]/, start);
  const doneEnd = done(/^実[績際]の?(?:終了|完了)|^(?:終了|完了)日?\(?実[績際]/, end);
  const no = header.findIndex(isNumberColumn);
  const who = find(/^(担当|assignee|owner)/);
  const progress = find(/^(進捗|達成率|progress)/);
  const used = new Set([start, end, doneStart, doneEnd, no, who, progress]);
  const named = find(/^(作業|タスク|工程|項目|内容|件名|名前|task|name)/);
  const name = named >= 0 && !used.has(named) ? named : heads.findIndex((_h, i) => !used.has(i));
  return name < 0 ? null : { name, start, end, doneStart, doneEnd, who, progress, no };
}

export type ScheduleRow = {
  /** 渡した行の何番目か */
  index: number;
  kind: "task" | "milestone" | "group";
  name: string;
  who: string;
  depth: number;
  from: Date | null;
  /** 最後の日（この日を含む） */
  to: Date | null;
  /** 実績の期間。終わっていなければ今日まで。着手前か、読めなければ null */
  actual: { from: Date; to: Date; open: boolean } | null;
  /** 0〜100。書いていなければ null */
  progress: number | null;
  /** 終了日を過ぎたのに終わっていない */
  late: boolean;
  /** 日付が読めない、または終了が開始より前 */
  bad: boolean;
  /** 実績の日付が読めない、または終了が開始より前 */
  badActual: boolean;
};
export type Schedule = { rows: ScheduleRow[]; from: Date; to: Date; days: number };

const DONE = /^(完了|済み?|done|✅|✔|☑)/i;
/** 進捗のセルを 0〜100 で読む。空か、読めなければ null */
export function readProgress(cell: string): number | null {
  const text = plain(cell);
  if (!text) return null;
  if (DONE.test(text)) return 100;
  const n = parseNum(text);
  if (!n) return null;
  return Math.min(100, Math.max(0, n.value));
}

/** 番号「1.2.3」の深さ（1 が 0）。番号でなければ null */
export const numberDepth = (no: string) => (/^\d+([.-]\d+)*\.?$/.test(no) ? no.replace(/\.$/, "").split(/[.-]/).length - 1 : null);

/** 番号 n が、番号 no の下（1 → 1.1）か */
export const isUnder = (no: string, n = "") => n.startsWith(no) && /^[.-]/.test(n.slice(no.length));

/** 開始と終了のセルを読む。片方だけでもよい。bad は、読めない日付か、終了が開始より前。実績は過ぎた日付なので、翌年とはみなさない（wrap = false） */
export function readSpan(a: string, b: string, now: Date, wrap = true): { from: Date | null; to: Date | null; bad: boolean } {
  const from = a ? dayOf(a, now) : null;
  let to = b ? dayOf(b, now) : null;
  // 年を省いた「12/20〜1/10」は年をまたぐ
  if (wrap && from && to && to < from && !/\d{4}/.test(b.normalize("NFKC"))) to = new Date(to.getFullYear() + 1, to.getMonth(), to.getDate());
  return { from, to, bad: (!!a && !from) || (!!b && !to) || (!!from && !!to && to < from) };
}

function actualSpan(a: string, b: string, now: Date): Pick<ScheduleRow, "actual" | "badActual"> {
  const { from, to, bad } = readSpan(a, b, now, false);
  const first = from ?? to;
  if (bad || !first) return { actual: null, badActual: bad };
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return { actual: { from: first, to: to ?? (today > first ? today : first), open: !to }, badActual: false };
}

/** 日付のある行が無ければ null */
export function readSchedule(cells: string[][], col: ScheduleColumns, now = new Date()): Schedule | null {
  const at = (row: string[], c: number) => (c < 0 ? "" : plain(row[c] ?? "").replace(/<br\s*\/?>/gi, " "));
  const numbers: string[] = [];
  const rows: ScheduleRow[] = [];
  cells.forEach((row, index) => {
    const [name, a, b] = [at(row, col.name), at(row, col.start), at(row, col.end)];
    const [doneA, doneB] = [at(row, col.doneStart), at(row, col.doneEnd)];
    if (!name && !a && !b && !doneA && !doneB) return;
    const { from, to, bad } = readSpan(a, b, now);
    const progress = readProgress(at(row, col.progress));
    const last = to ?? from;
    const no = at(row, col.no).normalize("NFKC");
    numbers.push(no);
    rows.push({
      index,
      // 計画に無かった作業は、実績の日付だけのことがある
      kind: a && b ? "task" : a || b ? "milestone" : doneA || doneB ? "task" : "group",
      name: name || "（名前なし）",
      who: at(row, col.who),
      depth: numberDepth(no) ?? 0,
      from: bad ? null : (from ?? to),
      to: bad ? null : last,
      ...actualSpan(doneA, doneB, now),
      progress,
      late: !bad && !doneB && col.progress >= 0 && !!last && daysLeft(last, now) < 0 && (progress ?? 0) < 100,
      bad,
    });
  });
  const dated = rows.flatMap((r) => [...(r.from && r.to ? [{ from: r.from, to: r.to }] : []), ...(r.actual ? [r.actual] : [])]);
  const [first] = dated;
  if (!first) return null;

  rows.forEach((g, i) => {
    if (g.kind !== "group") return;
    const no = (numbers[i] ?? "").replace(/\.$/, "");
    let under: ScheduleRow[];
    if (numberDepth(no) !== null) under = rows.filter((r, j) => r.kind !== "group" && isUnder(no, numbers[j]));
    else {
      const next = rows.findIndex((r, j) => j > i && r.kind === "group");
      under = rows.slice(i + 1, next < 0 ? undefined : next);
      for (const r of under) r.depth = Math.max(r.depth, 1);
    }
    for (const r of under) {
      if (!r.from || !r.to) continue;
      if (!g.from || r.from < g.from) g.from = r.from;
      if (!g.to || r.to > g.to) g.to = r.to;
    }
  });

  const min = dated.reduce((m, r) => (r.from < m ? r.from : m), first.from);
  const max = dated.reduce((m, r) => (r.to > m ? r.to : m), first.to);
  // 端の印が切れないよう、前後に少し空ける
  const from = addDays(min, -2);
  const to = addDays(max, 3);
  return { rows, from, to, days: daysLeft(to, from) + 1 };
}

export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** 1日の幅（px）。短い予定は日ごとに、長い予定は全体が見渡せるように */
export function dayWidth(days: number) {
  const px = days <= 35 ? 22 : days <= 130 ? 9 : days <= 400 ? 3.5 : 2;
  return Math.min(px, 6000 / days);
}

/** 目盛り。1日の幅に合わせて、日・週（月曜）・月ごとに出す */
export function ticks(s: Pick<Schedule, "from" | "days">, px: number): { at: number; label: string; month: boolean }[] {
  const out: { at: number; label: string; month: boolean }[] = [];
  for (let i = 0; i < s.days; i++) {
    const d = addDays(s.from, i);
    const first = d.getDate() === 1;
    const label = px >= 16 ? (first || !i ? `${d.getMonth() + 1}/${d.getDate()}` : String(d.getDate())) : px >= 6 ? (d.getDay() === 1 ? `${d.getMonth() + 1}/${d.getDate()}` : "") : first && (px * 30 >= 40 || d.getMonth() % 3 === 0) ? (d.getMonth() ? `${d.getMonth() + 1}月` : `${d.getFullYear()}年`) : "";
    if (label || first) out.push({ at: i, label, month: first });
  }
  return out;
}

/** 予定表にできる表のひな形。今日から始まる */
export function scheduleTable(now = new Date()) {
  const day = (n: number) => dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  const rows = [
    ["No", "作業", "担当", "開始", "終了", "進捗"],
    ["---", "---", "---", "---", "---", "---:"],
    ["1", "設計", "", "", "", ""],
    ["1.1", "要件定義", "", day(0), day(6), "0%"],
    ["1.2", "基本設計", "", day(7), day(16), "0%"],
    ["1.3", "設計レビュー", "", "", day(18), ""],
    ["2", "開発", "", "", "", ""],
    ["2.1", "実装", "", day(19), day(38), "0%"],
    ["2.2", "リリース", "", "", day(41), ""],
  ];
  return rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
}
