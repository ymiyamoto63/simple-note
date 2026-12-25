import type { Context } from "hono";
import type { Db } from "../db.ts";

/**
 * 以前の画面のための項目。サーバーを更新しても、開いたままのタブと、Service Worker が控えた画面は、次に開き直すまで以前のまま動く。
 * 以前の画面は、itemId が無いページを「まだ保存していない」とみなして削除を送らず、email が無いと「編集中」の表示で止まる。
 * 全員の画面が新しくなったら、このファイルと使っている所を消してよい（今の画面はどちらも読まない）
 */
export const oldPage = <T extends { id: string }>(p: T) => ({ ...p, itemId: p.id });
export const oldEditor = (e: { name: string; at: number }) => ({ ...e, email: e.name });

/**
 * ログインが無かった頃の画面（x-user に名前を付けてくる）への返事。今の画面なら null。
 * 401 を返すと、書いた分が「受け付けられなかった」扱いになり自動では送り直されない。503 なら手元に残り、新しい画面でログインした後に届く。
 * 差分の確認には「変更なし」と返し、版の番号（x-app-version）から「新しい版があります」の案内を出させる
 */
export function fromOldScreen(c: Context, db: Db): Response | null {
  if (c.req.header("x-user") === undefined) return null;
  if (c.req.method !== "GET" || c.req.path !== "/api/pages") return c.json({ error: "login" }, 503);
  return c.json({ pages: [], removed: [], seq: Number(c.req.query("since") ?? 0) || 0, epoch: db.epoch });
}
