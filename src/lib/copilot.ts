/**
 * Microsoft 365 Copilot との連携（API は使えないので、クリップボード＋横に並べた Copilot の窓）。
 * - 右クリックのメニュー項目は「Copilotプロンプト」というページの `## 見出し` ごとに1つ。無ければ既定の項目
 * - 選ぶと、プロンプトに選択箇所を差し込んでクリップボードへ入れ、Copilot の窓を前に出す。利用者はそこで貼って送るだけ
 */

export type CopilotPrompt = { label: string; template: string };

export const PROMPT_PAGE_TITLE = "Copilotプロンプト";

/** Copilot を開く URL の既定。「Copilotプロンプト」ページの説明部分に `URL: https://…` と書けば差し替えられる（社内のエージェント等） */
export const COPILOT_URL = "https://m365.cloud.microsoft/chat";

/** 最初の `## 見出し` より前に書かれた `URL: https://…` */
export function parseCopilotUrl(body: string): string | null {
  const head = body.split(/^##\s/m)[0];
  return /^\s*URL\s*[:：]\s*<?(https:\/\/[^\s>]+)>?\s*$/im.exec(head)?.[1] ?? null;
}

const Q = '"""';

export const DEFAULT_PROMPTS: CopilotPrompt[] = [
  { label: "質問する", template: `次の文章を読んで、最後に書く質問に答えてください。\n\n${Q}\n{選択}\n${Q}\n\n質問：` },
  { label: "翻訳する", template: `次の文章を、日本語なら英語に、それ以外なら日本語に翻訳してください。訳文だけを、元の Markdown の書式を保って返してください。\n\n${Q}\n{選択}\n${Q}` },
  { label: "要約する", template: `次の文章を、要点を3〜5行で要約してください。\n\n${Q}\n{選択}\n${Q}` },
  { label: "箇条書きにする", template: `次の文章を、Markdown の箇条書きに整理してください。内容は足さないでください。\n\n${Q}\n{選択}\n${Q}` },
  { label: "文章を整える", template: `次の文章の誤字・言い回しを直し、読みやすく整えてください。直した文章だけを返してください。\n\n${Q}\n{選択}\n${Q}` },
  { label: "表にする", template: `次の内容を Markdown の表にしてください。\n\n${Q}\n{選択}\n${Q}` },
  { label: "図（Mermaid）にする", template: `次の内容を表す図を、Mermaid の記法で \`\`\`mermaid のコードブロック1つにして返してください。\n\n${Q}\n{選択}\n${Q}` },
  { label: "画像にする", template: `次の内容を表すシンプルなイラストを作ってください。画像の中に文字は入れないでください。\n\n${Q}\n{選択}\n${Q}` },
  { label: "やることを抜き出す", template: `次のメモから、やること（担当者・期限が分かればそれも）を Markdown のチェックリスト（- [ ] ）で抜き出してください。\n\n${Q}\n{選択}\n${Q}` },
];

/** 「Copilotプロンプト」ページを新しく作る時の本文 */
export function defaultPromptPage(): string {
  const head =
    "右クリックの「Copilot」メニューの中身です。`## 見出し` がメニューの名前、その下の文がプロンプトになります。\n" +
    "`{選択}` は選んだ文章（選んでいない時はページ全体）、`{タイトル}` はページ名に置き換わります。`{選択}` が無いプロンプトは、末尾に選んだ文章を付けます。\n" +
    "このページを消すと、既定のメニューに戻ります。\n\n" +
    `URL: ${COPILOT_URL}\n` +
    "（↑「Copilot を開く」で開くページ。社内の Copilot エージェントを使う時は、そのリンクに書き換えてください）\n";
  return head + DEFAULT_PROMPTS.map((p) => `\n## ${p.label}\n\n${p.template}\n`).join("");
}

/** `## 見出し` ごとに区切る。最初の見出しより前は説明として無視。コードブロック内の # は見出しにしない */
export function parsePrompts(body: string): CopilotPrompt[] {
  const out: CopilotPrompt[] = [];
  let cur: { label: string; lines: string[] } | null = null;
  let fence = false;
  const push = () => {
    if (!cur) return;
    const template = cur.lines.join("\n").trim();
    if (cur.label && template) out.push({ label: cur.label, template });
  };
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      push();
      cur = { label: m[1], lines: [] };
    } else cur?.lines.push(line);
  }
  push();
  return out;
}

export function fillPrompt(template: string, vars: { selection: string; title: string }): string {
  const hasSel = template.includes("{選択}");
  let s = template.replaceAll("{選択}", vars.selection).replaceAll("{タイトル}", vars.title || "無題");
  if (!hasSel && vars.selection) s += `\n\n${Q}\n${vars.selection}\n${Q}`;
  return s;
}

// ---- クリップボードと Copilot の窓（ブラウザのみ） ----

/**
 * https（安全な接続）なら navigator.clipboard で入れる。http のまま使っている時（HTTPS=0、証明書未導入）は
 * navigator.clipboard が無いので、隠したテキスト欄を選んで copy コマンドで入れる。どちらもクリック等の操作の中で呼ぶこと
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* 下の方法で試す */
    }
  }
  const active = document.activeElement as HTMLElement | null;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  active?.focus({ preventScroll: true });
  return ok;
}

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

export function toast(msg: string) {
  window.dispatchEvent(new CustomEvent("demo-toast", { detail: msg }));
}

/** プロンプトを組み立ててクリップボードへ入れ、Copilot の窓を出す */
export async function sendToCopilot(prompt: CopilotPrompt, vars: { selection: string; title: string }, url?: string) {
  const text = fillPrompt(prompt.template, vars);
  // 先にコピーする（窓を前に出すとこちらのフォーカスが外れ、クリップボードに書けなくなる）。
  // クリックから数秒は操作中とみなされるので、その後に窓を開いてもポップアップとして止められない
  const ok = await copyText(text);
  openCopilot(url);
  toast(ok ? `「${prompt.label}」をコピーしました。Copilot の入力欄に貼り付けて（Ctrl+V）送信してください` : "クリップボードに入れられませんでした");
}
