import { okfText, readOkf } from "../../../../shared/okf";
import { lastName } from "../../../note/workspace";

/** 何のページか。… メニューで、関係のある操作だけを先に出すために見る。分からなければ null */
export type PageKind = "minutes" | "design" | "steps";

const WORDS: [PageKind, RegExp][] = [
  ["minutes", /議事録|議事メモ|会議|定例|打ち?合わ?せ|ミーティング|\bMTG\b/i],
  ["design", /設計|仕様|要件/],
  ["steps", /手順|チェックリスト/],
];
const byWords = (s: string) => WORDS.find(([, re]) => re.test(s))?.[0] ?? null;
const MINUTES_HEADING = /^#{1,6}\s+(?:議題|参加者|出席者|宿題)/m;

/** 本人が書いた種類、題名、会議らしい見出し、置き場所の順に見る */
export function pageKind({ title, body, folder }: { title: string; body: string; folder: string | null }): PageKind | null {
  return byWords(okfText(readOkf(body), "type")) ?? byWords(title) ?? (MINUTES_HEADING.test(body) ? "minutes" : byWords(folder ? lastName(folder) : ""));
}
