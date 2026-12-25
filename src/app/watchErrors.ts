import { sendError, state } from "../store";

/**
 * 画面で起きたエラーをサーバーの記録に送り、管理者が気付けるようにする。
 * 同じエラーは1回、開き直すまでに5種類まで。本文は送らない
 */
const MAX = 5;
/** 通信の失敗と、ブラウザやその拡張機能から来る物。直しようが無いか、画面に別の案内が出る */
const IGNORE = /ResizeObserver loop|^Script error|Failed to fetch|NetworkError|Load failed|dynamically imported module|Importing a module script failed|AbortError|TimeoutError/i;
const sent = new Set<string>();

export function noteError(error: unknown, message = String(error)) {
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  if (!state.account || state.needLogin || sent.size >= MAX || sent.has(message) || IGNORE.test(message) || /-extension:\/\//.test(stack)) return;
  sent.add(message);
  const version = document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content ?? "";
  sendError({ message, stack, path: location.pathname, version }).catch(() => {});
}

export function watchErrors() {
  // addEventListener ではなく onerror にするのは、CodeMirror が部品の例外をここへ渡すため
  window.onerror = (message, _source, _line, _column, error) => {
    noteError(error, error ? String(error) : String(message));
    return false; // コンソールにはこれまでどおり出す
  };
  addEventListener("unhandledrejection", (e) => noteError(e.reason));
}
