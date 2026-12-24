import type { Page } from "../../shared/types";
import { state } from "./state";

/** このページへのリンクを含むページと、その行。リンクは [タイトル](/p/ID) の形 */
export function backlinksOf(id: string) {
  const needle = `/p/${id}`;
  const out: { page: Page; line: string }[] = [];
  for (const p of state.pages.values()) {
    if (p.id === id) continue;
    const at = p.body.indexOf(needle);
    if (at < 0) continue;
    const start = p.body.lastIndexOf("\n", at) + 1;
    const end = p.body.indexOf("\n", at);
    out.push({ page: p, line: p.body.slice(start, end < 0 ? undefined : end) });
  }
  return out.sort((a, b) => b.page.updatedAt - a.page.updatedAt);
}

/** リンクはしていないが、タイトルが本文に出てくるページ（2文字以下のタイトルは誤検出が多いので見ない） */
export function mentionsOf(page: Page, linked: Set<string>) {
  const t = page.title.trim();
  if (t.length < 3) return [];
  const out: Page[] = [];
  for (const p of state.pages.values()) if (p.id !== page.id && !linked.has(p.id) && p.body.includes(t)) out.push(p);
  return out.slice(0, 20);
}
