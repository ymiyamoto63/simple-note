import { copyText } from "../../kit/clipboard";
import { toast } from "../../kit/toast";
import { COPILOT_URL, type CopilotPrompt, fillPrompt } from "./domain/prompts";

const WIN_NAME = "light-notes-copilot";
let win: Window | null = null;

/**
 * Copilot を画面の右端に細い窓で開く。開いていれば前に出すだけ（会話を消さない）。
 * 本アプリを再読み込みした後でも、同じ名前の窓が残っていればそれを使う
 */
export function openCopilot(url: string = COPILOT_URL): void {
  if (win && !win.closed) {
    win.focus();
    return;
  }
  const w = Math.min(480, Math.round(screen.availWidth * 0.34));
  const h = screen.availHeight;
  const left = ((screen as Screen & { availLeft?: number }).availLeft ?? 0) + screen.availWidth - w;
  const top = (screen as Screen & { availTop?: number }).availTop ?? 0;
  const features = `popup,width=${w},height=${h},left=${left},top=${top}`;
  // まず URL なしで名前だけ指定して開く。既にある窓（別オリジン）なら中身に触れず、そのまま前に出す
  const found = window.open("", WIN_NAME, features);
  if (!found) {
    // ポップアップが止められた時は普通のタブで開く
    window.open(url, "_blank");
    return;
  }
  let blank = false;
  try {
    blank = found.location.href === "about:blank";
  } catch {
    blank = false; // 別オリジン＝既に Copilot を開いている
  }
  if (blank) found.location.href = url;
  found.focus();
  win = found;
}

/** 文をクリップボードへ入れ、Copilot の窓を出す。コピーできたかを返す */
export async function handToCopilot(text: string, url?: string): Promise<boolean> {
  // 先にコピーする（窓を前に出すとこちらのフォーカスが外れ、クリップボードに書けなくなる）。
  // クリックから数秒は操作中とみなされるので、その後に窓を開いてもポップアップとして止められない
  const ok = await copyText(text);
  openCopilot(url);
  return ok;
}

/** プロンプトを組み立ててクリップボードへ入れ、Copilot の窓を出す */
export async function sendToCopilot(prompt: CopilotPrompt, vars: { selection: string; title: string }, url?: string) {
  const ok = await handToCopilot(fillPrompt(prompt.template, vars), url);
  toast(ok ? `「${prompt.label}」をコピーしました。Copilot の入力欄に貼り付けて（Ctrl+V）送信してください。直した文章は、右上の … の「答えを取り込む」で違いを見て入れられます` : "クリップボードに入れられませんでした", undefined, ok ? 7000 : 3000);
}
