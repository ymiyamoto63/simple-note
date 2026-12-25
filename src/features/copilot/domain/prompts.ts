import { fenceScanner } from "../../../../shared/fence";

/**
 * Microsoft 365 Copilot との連携（API は使えないので、クリップボード＋横に並べた Copilot の窓）。
 * - 右クリックのメニュー項目は「Copilotプロンプト」というページの `## 見出し` ごとに1つ。無ければ既定の項目
 * - 選ぶと、プロンプトに選択箇所を差し込んでクリップボードへ入れ、Copilot の窓を前に出す。利用者はそこで貼って送る
 * - 答えは、ページの「答えを取り込む」（panels.ts）で違いを見て本文に入れる
 */

export type CopilotPrompt = { label: string; template: string };

export const PROMPT_PAGE_TITLE = "Copilotプロンプト";

/** Copilot を開く URL の既定。「Copilotプロンプト」ページの説明部分に `URL: https://…` と書けば差し替えられる（社内のエージェント等） */
export const COPILOT_URL = "https://m365.cloud.microsoft/chat";

/** 最初の `## 見出し` より前に書かれた `URL: https://…` */
export function parseCopilotUrl(body: string): string | null {
  const [head = ""] = body.split(/^##\s/m);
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
  const inFence = fenceScanner();
  const push = () => {
    if (!cur) return;
    const template = cur.lines.join("\n").trim();
    if (cur.label && template) out.push({ label: cur.label, template });
  };
  for (const line of body.split("\n")) {
    const m = !inFence(line) && /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      push();
      cur = { label: m[1] ?? "", lines: [] };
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
