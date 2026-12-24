import { byText } from "../../shared/collate";
import { state } from "./state";

export const TEMPLATE_FOLDER = "テンプレート";
export const templates = () => [...state.pages.values()].filter((p) => p.folder === TEMPLATE_FOLDER).sort((a, b) => byText(a.title, b.title));

/** {{日付}} {{時刻}} {{名前}} {{タイトル}} を埋める */
export function fillTemplate(body: string, title: string, now = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const time = `${p(now.getHours())}:${p(now.getMinutes())}`;
  return body.replace(/\{\{\s*(日付|時刻|名前|タイトル)\s*\}\}/g, (_m, k: string) => (k === "日付" ? date : k === "時刻" ? time : k === "名前" ? state.me : title));
}
