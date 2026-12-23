/**
 * 添付のアップロード。終わるまで本文には仮の blob: URL が入っていて、その間はサーバーへ送らない。
 * 仮の URL はこの画面を閉じると使えなくなるので、今まさにアップロードしている分だけをここで覚える。
 */
const active = new Set<string>();

export function startUpload(url: string) {
  active.add(url);
  return () => active.delete(url);
}
export const uploadCount = () => active.size;

/** アップロードが終わるのを待っている仮の URL が本文にあるか */
export function isUploading(body: string) {
  if (!active.size || !body.includes("](blob:")) return false;
  for (const url of active) if (body.includes(`](${url})`)) return true;
  return false;
}

export const failedUpload = (name: string, why: string) => `<!-- アップロード失敗: ${name} (${why}) -->`;

/** 途中で閉じて終わらなかったアップロードの跡を、失敗の印に替える。アプリが入れた形だけを対象にする */
export function abandonUploads(body: string) {
  if (!body.includes("](blob:")) return body;
  return body.replace(/!?\[([^\]\n]*)\]\((blob:(?:https?:\/\/[^)\s]+\/)?[0-9a-f-]{36})\)/g, (all, name: string, url: string) =>
    active.has(url) ? all : failedUpload(name.replace(/^アップロード中: /, ""), "途中で画面が閉じられました"),
  );
}
