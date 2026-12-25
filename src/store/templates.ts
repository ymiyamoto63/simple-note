import { TEMPLATE_FOLDER } from "../../shared/tasks";
import { byText } from "../../shared/collate";
import { stampOf } from "../note/newNote";
import { state } from "./state";

export const templates = () => [...state.pages.values()].filter((p) => p.folder === TEMPLATE_FOLDER).sort((a, b) => byText(a.title, b.title));

/** {{日付}} {{時刻}} {{名前}} {{タイトル}} を埋める */
export function fillTemplate(body: string, title: string, now = new Date()) {
  const [date = "", time = ""] = stampOf(now).split(" ");
  return body.replace(/\{\{\s*(日付|時刻|名前|タイトル)\s*\}\}/g, (_m, k: string) => (k === "日付" ? date : k === "時刻" ? time : k === "名前" ? state.me : title));
}
