import { useState } from "preact/hooks";
import { errorText } from "../../kit/errorText";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";
import { useDismiss } from "../../kit/useDismiss";
import { signOut, state } from "../../store";
import { Avatar } from "./Avatar";

/** 右上のアイコン。プロファイル・メンバー・ログアウトの入口 */
export function AccountMenu() {
  const [open, setOpen] = useState(false);
  useDismiss(open, () => setOpen(false), ".account-wrap");
  const me = state.account;
  if (!me) return null;
  const go = (path: string) => {
    setOpen(false);
    navigate(path);
  };
  return (
    <div class="menu-wrap account-wrap">
      <button class="account-btn" title="プロファイル・ログアウト" aria-label={`${me.name}さんのメニュー`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Avatar of={me} size={30} />
      </button>
      {open && (
        <div class="menu account-menu">
          <div class="account-who">
            <Avatar of={me} size={40} />
            <div>
              <b>{me.name}</b>
              <small>{me.email}</small>
            </div>
          </div>
          <div class="menu-group">
            <button onClick={() => go("/profile")}>プロファイル</button>
            <button onClick={() => go("/members")}>メンバー</button>
          </div>
          {import.meta.env.VITE_DEMO !== "1" && (
            <div class="menu-group">
              <button
                title="この端末に控えたページも消します"
                onClick={() => {
                  setOpen(false);
                  signOut().catch((e) => toast(errorText(e)));
                }}
              >
                ログアウト
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
