import { type Okf, okfText, readOkf } from "../../../../shared/okf";
import { dayKey } from "../../../note/calendar";

/** ページ情報の stale_after（見直す日）。at が null なら、日付として読めない */
export function staleOf(okf: Okf | null): { raw: string; at: Date | null } | null {
  const raw = okfText(okf, "stale_after");
  if (!raw) return null;
  const [, y, m = "", d = ""] = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw) ?? [];
  const at = y ? new Date(+y, +m - 1, +d) : new Date(raw);
  const real = !Number.isNaN(+at) && (!y || at.getDate() === +d);
  return { raw, at: real ? at : null };
}
export const pageStale = (body: string) => (body.startsWith("---") ? staleOf(readOkf(body)) : null);

/** 今日から n か月後。月末を越える時は、その月の最後の日 */
export function monthsLater(n: number, now = new Date()): Date {
  const last = new Date(now.getFullYear(), now.getMonth() + n + 1, 0).getDate();
  return new Date(now.getFullYear(), now.getMonth() + n, Math.min(now.getDate(), last));
}

/** 見直す日だけを書き換える */
export function withStale(body: string, at: Date): string {
  const end = readOkf(body)?.end ?? 0;
  return body.slice(0, end).replace(/^stale_after:.*(?:\n[ \t].*)*$/m, `stale_after: ${dayKey(at)}`) + body.slice(end);
}
