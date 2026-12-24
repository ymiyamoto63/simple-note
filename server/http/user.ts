/** ヘッダーに入れた日本語（URL の形）を戻す。壊れていれば空 */
export const decoded = (h: string | undefined) => {
  try {
    return decodeURIComponent(h ?? "");
  } catch {
    return "";
  }
};
export const userName = (s: string) => s.trim().slice(0, 40) || "名無し";
/** 認証は無い。誰が書いたかは、各自がブラウザで入れた名前をそのまま信じる */
export const who = (h: string | undefined) => userName(decoded(h));
