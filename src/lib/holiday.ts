/** 国民の祝日（祝日法の決まりから計算する。2020年以降の決まりなので、それより前の年には使わない） */

const FIXED: Record<string, string> = {
  "1/1": "元日",
  "2/11": "建国記念の日",
  "2/23": "天皇誕生日",
  "4/29": "昭和の日",
  "5/3": "憲法記念日",
  "5/4": "みどりの日",
  "5/5": "こどもの日",
  "8/11": "山の日",
  "11/3": "文化の日",
  "11/23": "勤労感謝の日",
};
/** 月ごとの「第○月曜」 */
const MONDAYS: Record<number, [nth: number, name: string]> = { 1: [2, "成人の日"], 7: [3, "海の日"], 9: [3, "敬老の日"], 10: [2, "スポーツの日"] };
/** 春分・秋分の日（1980〜2099年に合う計算。正式には前の年の2月に決まる） */
const equinox = (y: number, base: number) => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));

const move = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

function named(d: Date): string | null {
  const [y, m, day] = [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  const monday = MONDAYS[m];
  if (monday && d.getDay() === 1 && Math.ceil(day / 7) === monday[0]) return monday[1];
  if (m === 3 && day === equinox(y, 20.8431)) return "春分の日";
  if (m === 9 && day === equinox(y, 23.2488)) return "秋分の日";
  return FIXED[`${m}/${day}`] ?? null;
}

export function holidayName(d: Date): string | null {
  const own = named(d);
  if (own) return own;
  // 日曜と重なった祝日は、次の祝日でない日に振り替える
  for (let p = move(d, -1); named(p); p = move(p, -1)) if (p.getDay() === 0) return "振替休日";
  // 祝日に挟まれた平日
  return d.getDay() !== 0 && named(move(d, -1)) && named(move(d, 1)) ? "国民の休日" : null;
}

/** 仕事が休みの理由。土日・祝日・年末年始（12/29〜1/3）。営業日なら null */
export function dayOff(d: Date): string | null {
  const [m, day] = [d.getMonth() + 1, d.getDate()];
  return holidayName(d) ?? ((m === 12 && day >= 29) || (m === 1 && day <= 3) ? "年末年始" : d.getDay() === 0 || d.getDay() === 6 ? "土日" : null);
}

/** d から step の向きに、d を含めて一番近い営業日 */
export function workday(d: Date, step: 1 | -1): Date {
  while (dayOff(d)) d = move(d, step);
  return d;
}
