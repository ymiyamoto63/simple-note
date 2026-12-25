import { createHash, randomBytes } from "node:crypto";
import type { Member } from "../../shared/types.ts";
import type { Db } from "../db.ts";

/** 使わないまま、この日数がたつとログインし直しになる */
export const SESSION_DAYS = 90;
const DAY = 86400_000;

// クッキーはポートを区別しない。https の Secure 付きと同じ名前だと、http（:8080）の側から書けなくなるので分ける
export const cookieName = (secure: boolean) => (secure ? "notes_session_s" : "notes_session");

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

/** ログインを覚える。返り値はブラウザに渡すクッキーの中身 */
export function startSession(db: Db, userId: string, now = Date.now()): string {
  const token = randomBytes(32).toString("base64url");
  db.dropSessions(now - SESSION_DAYS * DAY);
  db.addSession(digest(token), userId, now);
  return token;
}

export type Session = { user: Member; id: string; token: string; secure: boolean; /** 最後に控えてから1日以上たっている */ stale: boolean };

/** Cookie ヘッダーから、ログインしている人を見つける */
export function sessionOf(db: Db, cookie: string | undefined, now = Date.now()): Session | null {
  const all = new Map((cookie ?? "").split(";").map((c): [string, string] => [c.slice(0, c.indexOf("=")).trim(), c.slice(c.indexOf("=") + 1).trim()]));
  for (const secure of [true, false]) {
    const token = all.get(cookieName(secure));
    if (!token) continue;
    const id = digest(token);
    const found = db.session(id, now - SESSION_DAYS * DAY);
    if (found) return { user: found.user, id, token, secure, stale: now - found.seenAt > DAY };
  }
  return null;
}
