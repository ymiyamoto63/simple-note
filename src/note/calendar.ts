/** YYYY-MM-DD（端末の時刻で）。本文に書く日付にも、Map の鍵にも使う */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** その月を含む週を、日曜始まりで並べる */
export function monthWeeks(year: number, month: number): Date[][] {
  const start = 1 - new Date(year, month, 1).getDay();
  const weeks = Math.ceil((new Date(year, month + 1, 0).getDate() - start + 1) / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => new Date(year, month, start + w * 7 + d)));
}
