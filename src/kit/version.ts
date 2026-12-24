import { flush } from "./idb";

/**
 * 新しい版の案内。画面の版は、ビルド時に index.html へ埋めた app-version（開発中とデモには無い）。
 * サーバーは同期の返事のたびに今配っている版を返すので、違っていれば案内する。追加の通信はしない
 */
const mine = typeof document === "undefined" ? null : (document.querySelector?.<HTMLMetaElement>('meta[name="app-version"]')?.content ?? null);
let stale = false;
const listeners = new Set<() => void>();

export const isStale = () => stale;
export function onStale(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
function markStale() {
  if (stale) return;
  stale = true;
  listeners.forEach((f) => f());
}
export function noteVersion(served: string | null) {
  if (mine && served && served !== mine) markStale();
}
/** 後から読み込む部品（図の描画など）が、更新で入れ替わって見つからない時も案内する */
export function watchMissingParts() {
  addEventListener("vite:preloadError", markStale);
}

/** 新しい画面に切り替える。Service Worker は手元の画面を先に返すので、控えを新しくしてから開き直す */
export async function switchVersion() {
  await flush().catch(() => {});
  try {
    const res = await fetch("/", { cache: "reload" });
    if (res.ok && "caches" in window) for (const key of await caches.keys()) await (await caches.open(key)).put("/", res.clone());
  } catch {
    /* つながらなければ、そのまま開き直す */
  }
  location.reload();
}
