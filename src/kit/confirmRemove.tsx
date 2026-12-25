import { render } from "preact";
import { Icon } from "./icons";

/** 名前をそのまま並べる数。残りは「ほか◯件」にまとめる */
const SHOW = 5;

type Question = {
  title: string;
  /** 消した後にどうなるか */
  text?: string;
  /** 元に戻せない事。目立たせて出し、Enter を続けて押しても消えないよう、やめる方を先に選んでおく */
  final?: string;
  /** まとめて消す物の名前 */
  items?: string[];
  ok: string;
  cancel?: string;
};

let asking = false;
/** 確認を出している間か。window でキーを先に受け取る画面が、下で動かないために見る */
export const isAsking = () => asking;

/**
 * 消す前・捨てる前の確認。消してよければ true。
 * 背景の操作を止めるのと、閉じた時にフォーカスを戻すのは、ブラウザの <dialog> に任せる。
 * 待つ間も同期は進むので、ページの状態は答えを受け取ってから読み直す。
 */
export function confirmRemove({ title, text, final, items = [], ok, cancel = "キャンセル" }: Question): Promise<boolean> {
  if (asking) return Promise.resolve(false);
  asking = true;
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.append(host);
    const answer = (yes: boolean) => {
      if (!asking) return;
      asking = false;
      removeEventListener("popstate", leave);
      host.querySelector("dialog")?.close();
      render(null, host);
      host.remove();
      resolve(yes);
    };
    // 「戻る」で別の画面へ移ったら、前の画面への確認は残さない
    const leave = () => answer(false);
    addEventListener("popstate", leave);

    const onKeyDown = (e: KeyboardEvent) => {
      // 下の画面のショートカットを働かせない
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        answer(false);
      } else if (e.key === "Enter" && e.repeat) {
        // 開いた時の Enter を押したままでも、答えたことにしない
        e.preventDefault();
      } else if ((e.ctrlKey || e.metaKey) && /^[ks]$/i.test(e.key)) e.preventDefault();
    };
    render(
      <dialog
        class="confirm"
        role="alertdialog"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-text"
        onKeyDown={onKeyDown}
        onCancel={(e) => {
          e.preventDefault();
          answer(false);
        }}
        // ダブルクリックの2回目で、開いたばかりの確認を閉じない
        onMouseDown={(e) => e.target === e.currentTarget && e.detail < 2 && answer(false)}
      >
        {/* 文字を押してもフォーカスが外へ出ず、Esc が効き続けるようにする */}
        <div class="confirm-box" tabIndex={-1}>
          <span class="confirm-icon">
            <Icon name="trash" size={20} />
          </span>
          <h2 id="confirm-title">{title}</h2>
          <div id="confirm-text" class="confirm-text">
            {items.length > 0 && (
              <ul>
                {items.slice(0, SHOW).map((name, i) => (
                  <li key={i}>{name}</li>
                ))}
                {items.length > SHOW && <li class="muted">ほか{items.length - SHOW}件</li>}
              </ul>
            )}
            {final && <p class="confirm-final">{final}</p>}
            {text && <p>{text}</p>}
          </div>
          <div class="confirm-actions">
            <button type="button" class="confirm-cancel" onClick={() => answer(false)}>
              {cancel}
            </button>
            <button type="button" class="confirm-ok" onClick={(e) => e.detail < 2 && answer(true)}>
              {ok}
            </button>
          </div>
        </div>
      </dialog>,
      host,
    );
    host.querySelector("dialog")?.showModal();
    host.querySelector<HTMLElement>(final ? ".confirm-cancel" : ".confirm-ok")?.focus();
  });
}
