import type { Jump } from "../../note/find";
import { mentionText } from "../../../shared/people";
import { type Notice, state } from "../../store";
import { nameOf } from "../../kit/util";

export function noticeText(n: Notice): string {
  const folder = state.pages.get(n.pageId)?.folder;
  const what = { mention: "あなたを呼んでいます", new: `${folder ? `「${folder}」に` : ""}新しいページを作成`, moved: folder ? `「${folder}」に移動` : "移動" };
  return `${nameOf(n.by)}さんが${n.kind ? what[n.kind] : "更新"}`;
}
/** 呼ばれたお知らせは、その行を開いて自分の名前を光らせる */
export const noticeJump = (n: Notice): Jump | undefined => (n.kind === "mention" ? { line: n.line, terms: [mentionText(state.me)] } : undefined);
