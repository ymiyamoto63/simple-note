import type { Context, Hono } from "hono";
import type { Member } from "../../shared/types.ts";

/** ログインしている人を、入口（server/accounts/routes.ts）から各 API へ渡す */
export type Env = { Variables: { user: Member; session: string } };
export type App = Hono<Env>;

/** ヘッダーに入れた日本語（URL の形）を戻す。壊れていれば空 */
export const decoded = (h: string | undefined) => {
  try {
    return decodeURIComponent(h ?? "");
  } catch {
    return "";
  }
};
export const userName = (s: string) => s.trim().slice(0, 40) || "名無し";
/** 書いた人として記録する名前。ブラウザからは受け取らず、ログインしている人のものを使う */
export const who = (c: Context<Env>) => c.get("user").name;
