import { useEffect, useRef, useState } from "preact/hooks";
import { navigate } from "../kit/router";
import { retrySave, saveNow, state, unsavedPages } from "../store";
import { Icon } from "../kit/icons";
import { toast } from "../kit/toast";

/** Ctrl/Cmd+S のあと、サーバーに届くのを待つ時間。過ぎたら届いていないことを知らせる */
const SAVE_WAIT = 3000;

/** 保存の印。普段は小さな点だけで、保存できていない時は件数を出す。押すと、どのページがなぜ届いていないかが分かる */
export function SaveStatus() {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const s = state.saveState;
  const troubled = s === "error" || s === "offline";
  const label = s === "saved" ? "保存済み" : s === "pending" ? "保存中" : s === "offline" ? "オフライン（手元に保存済み・復帰後に送信）" : "保存できていません";
  /** Ctrl/Cmd+S への返事。saved になった時だけ ✓ を出す */
  const [reply, setReply] = useState<{ at: number; done: boolean } | null>(null);
  useEffect(() => {
    const ask = () => {
      if (!state.ready || state.needLogin) return;
      saveNow();
      setReply({ at: Date.now(), done: state.saveState === "saved" });
    };
    addEventListener("save-asked", ask);
    return () => removeEventListener("save-asked", ask);
  }, []);
  useEffect(() => {
    if (reply && !reply.done && s === "saved") setReply({ ...reply, done: true });
  }, [reply, s]);
  useEffect(() => {
    if (!reply) return;
    const t = setTimeout(
      () => {
        setReply(null);
        if (reply.done) return;
        // 待っていても届かないものがあれば、理由の一覧を開く
        if (unsavedPages().some((x) => x.stuck)) setOpen(true);
        else toast("この端末には保存済みです。サーバーへは、つながり次第送ります");
      },
      reply.done ? 1200 : SAVE_WAIT,
    );
    return () => clearTimeout(t);
  }, [reply]);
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
        {reply?.done && s === "saved" ? (
          <span class="save-dot is-saved is-reply" role="status" aria-label="保存済み">
            <Icon name="done" size={16} />
          </span>
        ) : (
          <span class={`save-dot is-${s}`} />
        )}
        {troubled && <span class="save-label"><span class="save-word">未保存 </span>{list.length}件</span>}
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
