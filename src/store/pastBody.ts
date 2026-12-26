import type { Past } from "../features/evm/domain/past";
import { addDays } from "../features/schedule/domain/schedule";
import { dayKey } from "../note/calendar";
import { remoteP } from "./remote";

const RETRY_AFTER = 30_000;
const cache = new Map<string, { past: Past; at: number; /** 届くのを待っている所 */ waiting: Set<() => void> }>();

/**
 * 過去の日の終わりの本文。無ければサーバーへ取りに行き、届いたら done を呼ぶ。
 * 過ぎた日の本文は変わらないので、画面を開いている間は1度しか取らない（取れなかった時は、少し空けてやり直す）
 */
export function pastBody(id: string, day: Date, done: () => void): Past {
  const key = `${id} ${dayKey(day)}`;
  const had = cache.get(key);
  if (had?.past.state === "loading") had.waiting.add(done);
  if (had && (had.past.state !== "failed" || Date.now() - had.at < RETRY_AFTER)) return had.past;
  const past: Past = { state: "loading" };
  const waiting = new Set([done]);
  cache.set(key, { past, at: Date.now(), waiting });
  const keep = (next: Past) => {
    cache.set(key, { past: next, at: Date.now(), waiting: new Set() });
    for (const fn of waiting) fn();
  };
  void remoteP.then((r) => r.bodyAt(id, +addDays(day, 1) - 1)).then(
    (body) => keep(body === null ? { state: "none" } : { state: "ok", body }),
    () => keep({ state: "failed" }),
  );
  return past;
}
