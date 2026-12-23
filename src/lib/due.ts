/** やることの期限。本文に「〆12/25」「期限:2026-12-25」「締切 1月10日」のように書く */
const LABEL = "(?:〆切?|締め?切り?|期限)[ 　]*[:：]?[ 　]*";
const N = "[\\d０-９]";
const SOURCE = `${LABEL}(?:(${N}{4})[-/／年](${N}{1,2})[-/／月](${N}{1,2})日?|(${N}{1,2})[/／月](${N}{1,2})日?)`;
const DUE = new RegExp(SOURCE);

export type Due = { at: Date; from: number; to: number };
const DAY = 86400_000;
const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** 期限の日（その日の0時）と、書いてある範囲。無い日付（2/30 など）は期限とみなさない */
export function dueOf(text: string, now = new Date()): Due | null {
  const m = DUE.exec(text);
  if (!m) return null;
  const n = (s: string) => Number(s.normalize("NFKC"));
  const month = n(m[2] ?? m[4]) - 1;
  const day = n(m[3] ?? m[5]);
  const make = (y: number) => {
    const d = new Date(y, month, day);
    return d.getMonth() === month && d.getDate() === day ? d : null;
  };
  let at: Date | null;
  if (m[1]) at = make(n(m[1]));
  else {
    // 年を省いたら今日に一番近い年。年明けに見た「〆12/25」は去年（＝期限切れ）、年末に書いた「〆1/10」は来年
    const y = now.getFullYear();
    at = [y - 1, y, y + 1].map(make).reduce<Date | null>((a, b) => (!a || (b && Math.abs(+b - +now) < Math.abs(+a - +now)) ? b : a), null);
  }
  return at && { at, from: m.index, to: m.index + m[0].length };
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
