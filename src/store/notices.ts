import type { Page } from "../../shared/types";
import { mentionLines } from "../../shared/people";
import { isWatched, noticeList, watchedWs } from "./mine";
import { type Notice, notify, state } from "./state";

const MAX_NOTICES = 50;

/** 見守るワークスペースへ、外から移ってきたか。前の置き場所ごと無くなっていれば、ワークスペースの改名や削除なので数えない */
const movedIn = (before: Page, p: Page) => before.folder !== p.folder && watchedWs(p.folder) !== null && watchedWs(before.folder) === null && (!before.folder || state.workspaces.has(before.folder));

/** back は、消えていたページが戻ってきた時 */
export function noticeChange(before: Page | undefined, p: Page, people: string[], back = false) {
  const old = mentionLines(before?.body ?? "", state.me, people);
  const now = mentionLines(p.body, state.me, people);
  const unread = state.notices.find((n) => n.pageId === p.id && !n.read);
  const base: Notice = { pageId: p.id, by: p.updatedBy, at: p.updatedAt, read: false };
  if (now.length > old.length) {
    // 打っている途中の保存でも届くので、数が増えた時だけ「呼ばれた」とみなす
    addNotice({ ...base, kind: "mention", line: now.find((l) => !old.includes(l)) ?? now[0] });
  } else if (unread?.kind === "mention") {
    // 呼ばれたお知らせが未読のうちは、ただの更新で上書きしない。その行の続きが書かれたら追いかける
    if (now.length && !now.includes(unread.line ?? "")) addNotice({ ...unread, line: now.find((l) => !old.includes(l)) ?? now[0] });
  } else if (!isWatched(p)) return;
  else if (!before) {
    if (!back) addNotice({ ...base, kind: "new" });
  } else if (movedIn(before, p)) addNotice({ ...base, kind: unread?.kind ?? "moved" });
  // 「新しいページ」が未読のうちは、書き足されてもただの更新にしない
  else if (before.body !== p.body && !unread?.kind) addNotice(base);
}

function addNotice(n: Notice) {
  state.notices = noticeList.update((now) => {
    // 同じ変更は、開いているどのタブにも届く。別のタブでもう読んだものを、未読に戻さない
    if (now.some((x) => x.pageId === n.pageId && x.read && x.at >= n.at)) return now;
    // 同じページの未読があれば1件にまとめる
    const next = [n, ...now.filter((x) => !(x.pageId === n.pageId && !x.read))];
    // 見守るワークスペースにまとめて届いても、呼ばれた未読が押し出されないようにする
    return [...next.filter(isCall), ...next.filter((x) => !isCall(x))].slice(0, MAX_NOTICES).sort((a, b) => next.indexOf(a) - next.indexOf(b));
  });
}

/** まだ読んでいない、名前を呼ばれたお知らせ */
export const isCall = (n: Notice) => n.kind === "mention" && !n.read;

export function markNoticesRead(pageId?: string) {
  if (!state.notices.some((n) => !n.read && (!pageId || n.pageId === pageId))) return;
  state.notices = noticeList.update((now) => now.map((n) => (!pageId || n.pageId === pageId ? { ...n, read: true } : n)));
  notify();
}

export const unreadCount = () => state.notices.filter((n) => !n.read && state.pages.has(n.pageId)).length;
