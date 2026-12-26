export function timeAgo(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "たった今";
  if (s < 3600) return `${Math.floor(s / 60)}分前`;
  if (s < 86400) return `${Math.floor(s / 3600)}時間前`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}日前`;
  const d = new Date(t);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/** 日付と時刻。今年なら年は省く */
export function dateTime(t: number) {
  const d = new Date(t);
  const year = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}/`;
  return `${year}${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 画面に出す名前。メールアドレスを名前にしている人は @ の前だけ出す */
export const nameOf = (name: string) => name.replace(/@.*/s, "");

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const modKey = isMac ? "⌘" : "Ctrl";
/** 画面に出すキーの書き方。「Ctrl+K」「⌘K」にそろえる */
export const combo = (key: string) => (isMac ? `⌘${key}` : `Ctrl+${key}`);

export function isTypingTarget(el: EventTarget | null) {
  const e = el as HTMLElement | null;
  return !!e && (e.isContentEditable || e.tagName === "INPUT" || e.tagName === "TEXTAREA" || !!e.closest?.(".cm-editor"));
}

/** textarea の高さを中身に合わせる。field-sizing: content が効くブラウザ（Chrome 系）では CSS だけで済むので何もしない */
const autoField = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");
export function fitHeight(el: HTMLTextAreaElement | null) {
  if (!el || autoField) return;
  el.style.height = "auto";
  el.style.height = el.scrollHeight + "px";
}

export const fileSize = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
