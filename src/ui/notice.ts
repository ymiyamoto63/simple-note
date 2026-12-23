import type { Jump } from "../lib/find";
import { mentionText } from "../lib/people";
import { type Notice, state } from "../lib/store";
import { nameOf } from "./util";

export const noticeText = (n: Notice) => `${nameOf(n.by)}さんが${n.kind === "mention" ? "あなたを呼んでいます" : "更新"}`;
/** 呼ばれたお知らせは、その行を開いて自分の名前を光らせる */
export const noticeJump = (n: Notice): Jump | undefined => (n.kind === "mention" ? { line: n.line, terms: [mentionText(state.me)] } : undefined);
