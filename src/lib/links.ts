/** リンクは [表示名](/p/ID) の形。名前を変えた時、表示名が旧名のまま（見出しへのリンクは「旧名 › 見出し」）のリンクだけ新しい名前にする */
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function renameLinks(body: string, id: string, from: string, to: string) {
  const old = from.replace(/[[\]]/g, "");
  const label = to.replace(/[[\]]/g, "") || "無題";
  if (!old || old === label) return body;
  return body.replace(new RegExp(`\\[${escRe(old)}( › [^\\]]*)?\\]\\(/p/${id}(#[^)]*)?\\)`, "g"), (_m, at: string | undefined, h: string | undefined) => `[${label}${at ?? ""}](/p/${id}${h ?? ""})`);
}
