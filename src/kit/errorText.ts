/** 画面に出すエラーの文。通信できなかった時のブラウザの英語（Failed to fetch など）は言い換える */
export function errorText(e: unknown): string {
  const err = e as { name?: string; message?: string } | undefined;
  if (err?.name === "TypeError" && /fetch|network|load failed/i.test(err.message ?? "")) return "サーバーにつながりません。通信を確かめてください";
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return "サーバーから返事がありません";
  return String(err?.message ?? e).slice(0, 120);
}
