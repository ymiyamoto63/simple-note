import { dayOff, workday } from "./holiday.ts";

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
  const at = makeDay(m[1], m[2] ?? m[4] ?? "", m[3] ?? m[5] ?? "", now);
  return at && { at, from: m.index, to: m.index + m[0].length };
}

const ONLY_DAY = /^(?:(\d{4})[-/年.])?(\d{1,2})[-/月.](\d{1,2})日?(?:\([日月火水木金土]\))?$/;
/** 日付だけの文字（12/25、2026-12-25、12月25日（金））を日付にする。ほかの文字があれば null */
export function dayOf(text: string, now = new Date()): Date | null {
  const m = ONLY_DAY.exec(text.normalize("NFKC").replace(/\s/g, ""));
  return m && makeDay(m[1], m[2] ?? "", m[3] ?? "", now);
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

/** note は日をずらした理由、keys は元の呼び名（「金」と打って絞り込めるように） */
export type DueChoice = { label: string; at: Date; note?: string; keys: string };

/** 〆 を打った時に出す候補。休みの日（土日・祝日・年末年始）に当たる曜日と月末は、近い営業日にずらす */
export function dueChoices(now = new Date()): DueChoice[] {
  const plus = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  const dow = now.getDay() || 7;
  const out: DueChoice[] = [
    { label: "今日", at: plus(0), keys: "今日" },
    { label: "明日", at: plus(1), keys: "明日" },
  ];
  const add = (label: string, moved: string, day: Date, step: 1 | -1) => {
    const at = workday(day, step);
    const off = dayOff(day);
    const c: DueChoice = off ? { label: moved, at, keys: label + moved, note: `${day.getMonth() + 1}/${day.getDate()}は${off}` } : { label, at, keys: label };
    if (daysLeft(at, now) < 0) return;
    // 同じ日は1つにまとめる。ずらした物は、どこへ行ったか分かるよう名前を残す
    const same = out.find((o) => +o.at === +at);
    if (!same) return void out.push(c);
    same.keys += ` ${c.keys}`;
    if (!c.note) return;
    same.label += `・${moved}`;
    same.note ??= c.note;
  };
  add("今週の金曜", "今週の最終営業日", plus(5 - dow), -1);
  const monday = plus(8 - dow);
  add("来週の月曜", "来週の最初の営業日", monday, 1);
  // 1週間まるごと休みの時は、前の週へ戻さない
  const friday = plus(12 - dow);
  if (+workday(friday, -1) >= +monday) add("来週の金曜", "来週の最終営業日", friday, -1);
  add("月末", "月末の営業日", new Date(now.getFullYear(), now.getMonth() + 1, 0), -1);
  // 2週間以内に4日以上の休みがあれば、休み明けも出す
  for (let n = 1, run = 0; n <= 28; n++) {
    if (dayOff(plus(n))) run++;
    else {
      if (run >= 4) {
        const at = plus(n);
        const label = at.getMonth() === 0 && at.getDate() < 10 ? "年明けの初日" : "連休明け";
        if (!out.some((o) => +o.at === +at)) out.push({ label, at, keys: `${label} 休み明け` });
        break;
      }
      run = 0;
      if (n > 14) break;
    }
  }
  return out;
}

/** 本文に書く形（〆12/25）。年を省くと別の年に読める遠い日には、年も付ける */
export function dueText(at: Date, now = new Date()) {
  const day = `${at.getMonth() + 1}/${at.getDate()}`;
  return +(dueOf(`〆${day}`, now)?.at ?? 0) === +startOf(at) ? `〆${day}` : `〆${at.getFullYear()}/${day}`;
}

/** 1行の期限を書き換える。まだ無ければ最後に足し、null なら外す */
export function withDue(raw: string, at: Date | null, now = new Date()) {
  const d = dueOf(raw, now);
  if (!d) return at ? `${raw.trimEnd()} ${dueText(at, now)}` : raw;
  if (at) return raw.slice(0, d.from) + dueText(at, now) + raw.slice(d.to);
  return `${raw.slice(0, d.from).trimEnd()}${raw.slice(d.to).trimEnd()}`;
}
