import { DEFAULT_TYPE, type Okf, okfText, readOkf } from "../../../../shared/okf";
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

/** 見直す日だけを書き換える。ページ情報が無ければ作り、null なら見直す日を外す（ほかの項目は残す） */
export function withStale(body: string, at: Date | null): string {
  const end = readOkf(body)?.end ?? 0;
  const [head, rest] = [body.slice(0, end), body.slice(end)];
  const line = at && `stale_after: ${dayKey(at)}`;
  const old = /^stale_after:.*(?:\n[ \t].*)*$/m;
  if (line) {
    if (!head) return `---\n${line}\n---\n${rest}`;
    return (old.test(head) ? head.replace(old, line) : head.replace(/---\r?\n?$/, (close) => `${line}\n${close}`)) + rest;
  }
  const left = head.replace(/^stale_after:.*\n(?:[ \t].*\n)*/m, "");
  if (/^---\r?\n---\r?\n?$/.test(left)) return rest;
  // OKF の項目が1つも無くなると、残りの項目がページ情報と見なされなくなる
  return (left && !readOkf(left) ? left.replace(/^---\r?\n/, (open) => `${open}type: ${DEFAULT_TYPE}\n`) : left) + rest;
}
