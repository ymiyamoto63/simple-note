import type { Jump } from "../note/find";
import { navigate } from "../kit/router";

/** ページを開いて、その中の場所まで移る。開いているページなら、その場で移る */
let pending: (Jump & { id: string }) | null = null;
const EVENT = "page-jump";

export function openAt(id: string, jump: Jump) {
  pending = { ...jump, id };
  navigate(`/p/${id}`);
  dispatchEvent(new Event(EVENT));
}
export function takeJump(id: string): Jump | null {
  const j = pending;
  if (j?.id !== id) return null;
  pending = null;
  return j;
}
export function onJump(fn: () => void) {
  addEventListener(EVENT, fn);
  return () => removeEventListener(EVENT, fn);
}
