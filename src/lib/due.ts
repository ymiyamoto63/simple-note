/** やることの期限。本文に「〆12/25」「期限:2026-12-25」「締切 1月10日」のように書く */
const LABEL = "(?:〆切?|締め?切り?|期限)[ 　]*[:：]?[ 　]*";
const N = "[\\d０-９]";
const SOURCE = `${LABEL}(?:(${N}{4})[-/／年](${N}{1,2})[-/／月](${N}{1,2})日?|(${N}{1,2})[/／月](${N}{1,2})日?)`;
const DUE = new RegExp(SOURCE);

export type Due = { at: Date; from: number; to: number };
const DAY = 86400_000;
const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** 年月日の文字から日付を作る。年を省いたら今日に一番近い年。無い日付（2/30 など）は null */
function makeDay(year: string | undefined, monthText: string, dayText: string, now: Date): Date | null {
  const n = (s: string) => Number(s.normalize("NFKC"));
  const month = n(monthText) - 1;
  const day = n(dayText);
  const make = (y: number) => {
    const d = new Date(y, month, day);
    return d.getMonth() === month && d.getDate() === day ? d : null;
  };
  if (year) return make(n(year));
  // 年明けに見た「〆12/25」は去年（＝期限切れ）、年末に書いた「〆1/10」は来年
  const y = now.getFullYear();
  return [y - 1, y, y + 1].map(make).reduce<Date | null>((a, b) => (!a || (b && Math.abs(+b - +now) < Math.abs(+a - +now)) ? b : a), null);
}

/** 期限の日（その日の0時）と、書いてある範囲。無い日付（2/30 など）は期限とみなさない */
export function dueOf(text: string, now = new Date()): Due | null {
  const m = DUE.exec(text);
  if (!m) return null;
  const at = makeDay(m[1], m[2] ?? m[4], m[3] ?? m[5], now);
  return at && { at, from: m.index, to: m.index + m[0].length };
}

const ONLY_DAY = /^(?:(\d{4})[-/年.])?(\d{1,2})[-/月.](\d{1,2})日?(?:\([日月火水木金土]\))?$/;
/** 日付だけの文字（12/25、2026-12-25、12月25日（金））を日付にする。ほかの文字があれば null */
export function dayOf(text: string, now = new Date()): Date | null {
  const m = ONLY_DAY.exec(text.normalize("NFKC").replace(/\s/g, ""));
  return m && makeDay(m[1], m[2], m[3], now);
}

/** 今日から何日後か（過ぎていれば負） */
export const daysLeft = (at: Date, now = new Date()) => Math.round((+startOf(at) - +startOf(now)) / DAY);
export const withoutDue = (text: string, now = new Date()) => {
  const d = dueOf(text, now);
  return d ? (text.slice(0, d.from) + text.slice(d.to)).replace(/\s{2,}/g, " ").trim() : text;
};

const WEEK = "日月火水木金土";
export function dueLabel(at: Date, now = new Date()) {
  const n = daysLeft(at, now);
  const date = `${at.getFullYear() === now.getFullYear() ? "" : `${at.getFullYear()}/`}${at.getMonth() + 1}/${at.getDate()}（${WEEK[at.getDay()]}）`;
  if (n === 0) return "今日";
  if (n === 1) return "明日";
  return n < 0 ? `${date} ${-n}日超過` : date;
}

/** 〆 を打った時に出す候補 */
export function dueChoices(now = new Date()): { label: string; at: Date }[] {
  const plus = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  const dow = now.getDay();
  const out = [
    { label: "今日", at: plus(0) },
    { label: "明日", at: plus(1) },
    { label: "今週の金曜", at: plus(5 - (dow || 7)) },
    { label: "来週の月曜", at: plus(8 - (dow || 7)) },
    { label: "来週の金曜", at: plus(12 - (dow || 7)) },
    { label: "月末", at: new Date(now.getFullYear(), now.getMonth() + 1, 0) },
  ];
  return out.filter((c, i) => daysLeft(c.at, now) >= 0 && out.findIndex((o) => +o.at === +c.at) === i);
}
