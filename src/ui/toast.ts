/** 画面下の短いお知らせ。action を付けると「元に戻す」などのボタンが出る */
export type ToastAction = { label: string; run: () => void };
export function toast(text: string, action?: ToastAction, ms = action ? 6000 : 3000) {
  window.dispatchEvent(new CustomEvent("app-toast", { detail: { text, action, ms } }));
}
