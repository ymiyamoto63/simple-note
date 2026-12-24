import { COPILOT_URL, DEFAULT_PROMPTS, PROMPT_PAGE_TITLE, defaultPromptPage, parseCopilotUrl, parsePrompts, type CopilotPrompt } from "./domain/prompts";
import { navigate } from "../../kit/router";
import { createPage, state } from "../../store";

/** 「Copilotプロンプト」ページ（チームで共有）を探す。複数あれば最近更新した方 */
function promptPage() {
  let found = null as ReturnType<typeof state.pages.get> | null;
  for (const p of state.pages.values()) if (p.title.trim() === PROMPT_PAGE_TITLE && (!found || p.updatedAt > found.updatedAt)) found = p;
  return found;
}

export function copilotPrompts(): CopilotPrompt[] {
  const p = promptPage();
  const list = p ? parsePrompts(p.body) : [];
  return list.length ? list : DEFAULT_PROMPTS;
}

export function openPromptPage() {
  const p = promptPage() ?? createPage({ title: PROMPT_PAGE_TITLE, body: defaultPromptPage() });
  navigate(`/p/${p.id}`);
}

/** 「Copilot を開く」の行き先（プロンプトのページで変えられる） */
export function copilotUrl(): string {
  const p = promptPage();
  return (p && parseCopilotUrl(p.body)) || COPILOT_URL;
}
