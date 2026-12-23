import { useEffect, useRef, useState } from "preact/hooks";
import { navigate } from "../lib/router";
import { retrySave, state, unsavedPages } from "../lib/store";

/** 保存の印。普段は小さな点だけで、保存できていない時は件数を出す。押すと、どのページがなぜ届いていないかが分かる */
export function SaveStatus() {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const s = state.saveState;
  const troubled = s === "error" || s === "offline";
  const label = s === "saved" ? "保存済み" : s === "pending" ? "保存中" : s === "offline" ? "オフライン（手元に保存済み・復帰後に送信）" : "保存できていません";
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("mousedown", down);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("mousedown", down);
      removeEventListener("keydown", key);
    };
  }, [open]);
  const list = open || troubled ? unsavedPages() : [];
  return (
    <div class="save-status" ref={wrap}>
      <button class={"save-btn" + (troubled ? " is-troubled" : "")} title={label} aria-label={troubled ? `${label} ${list.length}件` : label} aria-expanded={open} disabled={s === "saved" && !open} onClick={() => setOpen(!open)}>
        <span class={`save-dot is-${s}`} />
        {troubled && <span class="save-label">未保存 {list.length}件</span>}
      </button>
      {open && (
        <div class="notice-pop save-pop">
          <h4>
            {list.length ? "サーバーに届いていないページ" : "すべて保存しました"}
            {list.length > 0 && <button onClick={retrySave}>もう一度送る</button>}
          </h4>
          {list.map((x) => (
            <button
              key={x.id}
              class={"notice-item" + (x.stuck ? " is-unread" : "")}
              disabled={!x.canOpen}
              onClick={() => {
                setOpen(false);
                navigate(`/p/${x.id}`);
              }}
            >
              {x.title}
              <small>{x.reason}</small>
            </button>
          ))}
          {list.length > 0 && <div class="save-note">書いた内容はこのブラウザに残っています。届くまで、このブラウザの閲覧データを消さないでください。</div>}
        </div>
      )}
    </div>
  );
}
