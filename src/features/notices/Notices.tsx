import { useState } from "preact/hooks";
import { Icon } from "../../kit/icons";
import { navigate } from "../../kit/router";
import { useDismiss } from "../../kit/useDismiss";
import { nameOf, timeAgo } from "../../kit/util";
import { isCall, markNoticesRead, state, unreadCount } from "../../store";
import { openAt } from "../../store/jump";
import { toRead } from "../reads/reads";
import { plainText } from "../../../shared/tasks";
import { noticeJump, noticeText } from "./notice";

/** 更新のお知らせ: 自分が書いたページを誰かが変えた時。この端末だけで数える（サーバーには何も足さない） */
export function Notices() {
  const [open, setOpen] = useState(false);
  useDismiss(open, () => setOpen(false), ".notice-wrap");
  // 読んだ確認は、押すまで残す
  const asks = toRead();
  const n = unreadCount() + asks.length;
  // 呼ばれた未読は、ほかのお知らせが多くても見えるよう先に出す
  const known = state.notices.filter((x) => state.pages.has(x.pageId));
  const list = [...known.filter(isCall), ...known.filter((x) => !isCall(x))].slice(0, 20);
  return (
    <div class="notice-wrap">
      <button class="notice-btn" title="お知らせ" aria-label={`お知らせ ${n}件`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="bell" />
        {n > 0 && <span class="badge">{n > 9 ? "9+" : n}</span>}
      </button>
      {open && (
        <div class="notice-pop">
          <h4>
            お知らせ
            {n > asks.length && <button onClick={() => markNoticesRead()}>すべて既読</button>}
          </h4>
          {asks.map((a) => (
            <button
              key={`ask:${a.pageId}`}
              class="notice-item is-unread"
              onClick={() => {
                setOpen(false);
                navigate(`/p/${a.pageId}`);
              }}
            >
              {state.pages.get(a.pageId)?.title || "無題"}
              <small>{nameOf(a.by)}さんが、読んだ確認を頼んでいます・{timeAgo(a.at)}</small>
            </button>
          ))}
          {list.map((x) => (
            <button
              key={`${x.pageId}:${x.at}:${x.kind ?? ""}`}
              class={"notice-item" + (x.read ? "" : " is-unread")}
              onClick={() => {
                setOpen(false);
                openAt(x.pageId, noticeJump(x) ?? {});
              }}
            >
              {state.pages.get(x.pageId)?.title || "無題"}
              <small>
                {noticeText(x)}・{timeAgo(x.at)}
                {x.line && <span class="notice-line">{plainText(x.line.replace(/^[\s>#]*(?:[-*+]\s+)?(?:\[[ xX]\]\s*)?/, "")).slice(0, 120)}</span>}
              </small>
            </button>
          ))}
          {!list.length && !asks.length && <div class="notice-empty">まだありません。自分が書いたページや、見守っているページ・ワークスペースの更新と、「@自分の名前」で呼ばれた時に、ここに出ます。</div>}
        </div>
      )}
    </div>
  );
}
