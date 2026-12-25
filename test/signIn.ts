import { startSession } from "../server/accounts/session.ts";
import type { createApp } from "../server/app.ts";
import type { Db } from "../server/db.ts";

const empty = { department: "", title: "", rank: "", extension: "", about: "", avatar: "" };

/** その名前の人としてログインしたクッキー。いなければアカウントも作る（パスワードの計算は省く） */
export function cookieOf(db: Db, name = "佐藤"): string {
  if (!db.members().some((m) => m.id === name)) db.addUser({ ...empty, id: name, email: `${encodeURIComponent(name)}@example.com`, name, password: "" });
  return `notes_session=${startSession(db, name)}`;
}

/** ログインした人として API を呼ぶ */
export function signedIn(app: ReturnType<typeof createApp>, db: Db, name?: string) {
  const cookie = cookieOf(db, name);
  return { request: async (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { ...(init.headers as Record<string, string>), cookie } }) };
}
