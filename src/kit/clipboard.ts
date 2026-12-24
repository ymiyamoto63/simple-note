/**
 * 文字をクリップボードへ入れる。https（安全な接続）なら navigator.clipboard で入れる。http のまま使っている時（HTTPS=0、証明書未導入）は
 * navigator.clipboard が無いので、隠したテキスト欄を選んで copy コマンドで入れる。どちらもクリック等の操作の中で呼ぶこと
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* 下の方法で試す */
    }
  }
  const active = document.activeElement as HTMLElement | null;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  active?.focus({ preventScroll: true });
  return ok;
}
