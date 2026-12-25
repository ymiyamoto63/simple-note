import { randomUUID } from "node:crypto";
import { nameOnly, sameName } from "../../shared/people.ts";
import { PROFILE_FIELDS, type Member, type Profile } from "../../shared/types.ts";
import type { Db } from "../db.ts";
import { hashPassword } from "./password.ts";

/** 登録とプロファイルの決まり。断る理由は、そのまま画面に出せる文で返す */
export const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;
type Fields = Record<string, unknown>;
export type Refused = { error: string };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const emailOf = (v: unknown) => text(v, 254).normalize("NFKC").toLowerCase();

export function badPassword(v: unknown): string | null {
  if (typeof v !== "string" || [...v].length < MIN_PASSWORD) return `パスワードは${MIN_PASSWORD}文字以上にしてください`;
  return v.length > MAX_PASSWORD ? `パスワードは${MAX_PASSWORD}文字までです` : null;
}

/** 名前は、書いた人・担当・お知らせの宛先を見分ける鍵なので、ほかの人と重ならないようにする。self は本人の id */
export function readProfile(db: Db, b: Fields, self = ""): Profile | Refused {
  const name = text(b.name, 40);
  // 「@」より後ろは名前として読まれない（shared/people.ts）
  if (!nameOnly(name)) return { error: "名前を入れてください" };
  if (db.members().some((m) => m.id !== self && sameName(m.name, name))) return { error: `「${name}」さんはすでに使っています。「${name}（営業）」のように見分けられる名前にしてください` };
  const rest = Object.fromEntries(PROFILE_FIELDS.map((f) => [f, text(b[f], f === "about" ? 500 : 60)]));
  return { name, department: "", title: "", rank: "", extension: "", about: "", ...rest };
}

export async function createAccount(db: Db, b: Fields): Promise<Member | Refused> {
  const email = emailOf(b.email);
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return { error: "メールアドレスを確かめてください" };
  const weak = badPassword(b.password);
  if (weak || typeof b.password !== "string") return { error: weak ?? "" };
  const taken = () => (db.login(email) ? { error: "このメールアドレスは登録済みです。「ログイン」から入ってください" } : null);
  const first = taken() ?? readProfile(db, b);
  if ("error" in first) return first;
  const password = await hashPassword(b.password);
  // 計算を待つ間に、同じアドレスや名前で登録されたかもしれないので、入れる直前にもう一度確かめる
  const profile = taken() ?? readProfile(db, b);
  if ("error" in profile) return profile;
  const member = { id: randomUUID(), email, avatar: "", ...profile };
  db.addUser({ ...member, password });
  return member;
}
