import type { Context, MiddlewareHandler } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { deleteCookie, setCookie } from "hono/cookie";
import type { Member } from "../../shared/types.ts";
import type { Db } from "../db.ts";
import { jsonFields } from "../http/json.ts";
import { fromOldScreen } from "../http/oldScreens.ts";
import type { App, Env } from "../http/user.ts";
import { badPassword, createAccount, emailOf, readProfile } from "./account.ts";
import { checkPassword, hashPassword } from "./password.ts";
import { avatarRoutes } from "./avatar.ts";
import { cookieName, SESSION_DAYS, sessionOf, startSession } from "./session.ts";

/** 続けて間違えたら、しばらく待ってもらう（総当たりを防ぐ）。もうログインしている人には影響しない */
const TRIES = 10;
const WAIT_MS = 5 * 60_000;
const MAX_BODY = 16 * 1024;

/** 接続元のアドレス。テストのようにサーバーを通さない時は分からない */
function address(c: Context<Env>): string {
  try {
    return getConnInfo(c).remote.address ?? "不明";
  } catch {
    return "不明";
  }
}

/** ログインと登録。ここより後に登録する API と添付は、ログインした人だけが使える */
export function accountRoutes(app: App, db: Db) {
  const failed = new Map<string, { count: number; until: number }>();
  const locked = (key: string) => {
    const f = failed.get(key);
    if (f && f.until < Date.now()) failed.delete(key);
    return (failed.get(key)?.count ?? 0) >= TRIES;
  };
  const miss = (key: string) => {
    if (failed.size > 1000) for (const [k, f] of failed) if (f.until < Date.now()) failed.delete(k);
    failed.set(key, { count: (failed.get(key)?.count ?? 0) + 1, until: Date.now() + WAIT_MS });
  };
  const LOCKED = { error: "続けて間違えたため、少しの間ログインできません。5分ほど待ってからお試しください" };

  const isSecure = (c: Context<Env>) => new URL(c.req.url).protocol === "https:";
  const keep = (c: Context<Env>, token: string, secure: boolean) => setCookie(c, cookieName(secure), token, { httpOnly: true, sameSite: "Lax", path: "/", secure, maxAge: SESSION_DAYS * 86400 });
  const enter = (c: Context<Env>, user: Member, status: 200 | 201) => {
    keep(c, startSession(db, user.id), isSecure(c));
    return c.json(user, status);
  };
  const body = async (c: Context<Env>) => {
    const text = await c.req.text();
    return text.length > MAX_BODY ? {} : jsonFields(text);
  };

  /** 記録に書く時の、だれがどこから。メールアドレスの形でない物は、パスワードを入れ間違えたのかもしれないので書かない */
  const from = (c: Context<Env>, email: string) => `${/^[^\s@]+@[^\s@]+$/.test(email) ? email : "（メールアドレスの形でない入力）"}　接続元 ${address(c)}`;

  app.post("/api/accounts", async (c) => {
    const made = await createAccount(db, await body(c));
    if ("error" in made) return c.json(made, 400);
    console.info(`[account] ${made.name} がアカウントを作成　${from(c, made.email)}`);
    return enter(c, made, 201);
  });

  app.post("/api/session", async (c) => {
    const b = await body(c);
    const email = emailOf(b.email);
    if (locked(email)) {
      console.warn(`[login] 続けて間違えたため断った　${from(c, email)}`);
      return c.json(LOCKED, 429);
    }
    miss(email); // 計算を待つ間に何度も試されないよう、先に数えておく
    const found = db.login(email);
    const ok = await checkPassword(typeof b.password === "string" ? b.password.slice(0, 1000) : "", found?.password ?? null);
    const user = ok && db.members().find((m) => m.id === found?.id);
    if (!user) {
      console.warn(`[login] 失敗　${from(c, email)}`);
      return c.json({ error: "メールアドレスかパスワードが違います" }, 400);
    }
    failed.delete(email);
    console.info(`[login] ${user.name} がログイン　${from(c, email)}`);
    return enter(c, user, 200);
  });

  // 画面の部品（/assets/ など）にはノートの中身が入っていないので、だれにでも配る
  const signedIn: MiddlewareHandler<Env> = async (c, next) => {
    const s = sessionOf(db, c.req.header("cookie"));
    if (!s) return fromOldScreen(c, db) ?? c.json({ error: "login" }, 401);
    c.set("user", s.user);
    c.set("session", s.id);
    if (s.stale) {
      db.touchSession(s.id, Date.now());
      keep(c, s.token, s.secure);
    }
    return next();
  };
  app.use("/api/*", signedIn);
  app.use("/f/*", signedIn);

  app.delete("/api/session", (c) => {
    db.removeSession(c.get("session"));
    console.info(`[login] ${c.get("user").name} がログアウト`);
    for (const secure of [true, false]) deleteCookie(c, cookieName(secure), { path: "/", secure });
    return c.body(null, 204);
  });

  app.get("/api/me", (c) => c.json(c.get("user")));
  app.put("/api/me", async (c) => {
    const user = c.get("user");
    const profile = readProfile(db, await body(c), user.id);
    if ("error" in profile) return c.json(profile, 400);
    db.setProfile(user.id, profile);
    if (profile.name !== user.name) console.info(`[account] ${user.name} が名前を ${profile.name} に変更`);
    return c.json({ ...user, ...profile });
  });
  app.put("/api/me/password", async (c) => {
    const user = c.get("user");
    const b = await body(c);
    if (locked(user.email)) return c.json(LOCKED, 429);
    miss(user.email);
    if (typeof b.current !== "string" || !(await checkPassword(b.current.slice(0, 1000), db.login(user.email)?.password ?? null))) return c.json({ error: "今のパスワードが違います" }, 400);
    failed.delete(user.email);
    const weak = badPassword(b.next);
    if (weak || typeof b.next !== "string") return c.json({ error: weak ?? "" }, 400);
    db.setPassword(user.id, await hashPassword(b.next), c.get("session"));
    console.info(`[account] ${user.name} がパスワードを変更`);
    return c.body(null, 204);
  });
  app.get("/api/members", (c) => c.json(db.members()));
  avatarRoutes(app, db);
}
