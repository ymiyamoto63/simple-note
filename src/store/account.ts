import type { Member, Profile } from "../../shared/types";
import * as idb from "../kit/idb";
import { connect } from "./connection";
import { hiddenTotals, PERSONAL_KEYS } from "./mine";
import { hasUnsent, notify, state } from "./state";
import { dropUndoStates } from "./undoStates";

/** この端末で最後にログインした人の id と時刻（時刻は、同じ人でもほかのタブに気付かせるため） */
const LAST_KEY = "light-notes-account";

export function setAccount(m: Member) {
  state.account = m;
  state.me = m.name;
  idb.kvSet("account", m);
  notify();
}

/** ログインした後は、画面を開き直して最初から始める。送り残しはそのまま残り、開き直した後に送られる */
async function start(m: Member) {
  try {
    const last = localStorage.getItem(LAST_KEY)?.split(" ")[0];
    // 同じブラウザを別の人が使い始めた。前の人のピン留めやお知らせは見せない（名前だけで使っていた頃の分は引き継ぐ）
    if (last && last !== m.id) {
      dropUndoStates();
      for (const key of PERSONAL_KEYS) {
        localStorage.removeItem(key);
        idb.del("kv", key);
      }
    }
    localStorage.setItem(LAST_KEY, `${m.id} ${Date.now()}`);
  } catch {
    /* 保存できない環境では、もともと残っていない */
  }
  setAccount(m);
  await idb.flush();
  location.reload();
}

const DEMO = "デモでは使えません";

export async function signIn(email: string, password: string) {
  const m = await (await connect()).signIn?.(email, password);
  if (!m) throw new Error(DEMO);
  await start(m);
}

export async function register(a: { email: string; password: string; name: string }) {
  const m = await (await connect()).register?.(a);
  if (!m) throw new Error(DEMO);
  await start(m);
}

/** ログアウト。共用の PC に残らないよう、手元のページも消す */
export async function signOut() {
  await idb.flush();
  // ほかのタブの送り残しも、控えには入っている
  if (hasUnsent() || (await idb.getAll("outbox")).length) throw new Error("まだサーバーに届いていない変更があります。右上の印が消えてから、もう一度お試しください");
  await (await connect()).signOut?.();
  for (const id of hiddenTotals.ids()) hiddenTotals.set(id, false); // 表の見出しの文字が入っている
  dropUndoStates();
  await idb.clear().catch(() => {}); // 消せなくても、ログアウトは済んでいる
  location.reload();
}

export async function saveProfile(p: Profile) {
  setAccount(await (await connect()).saveProfile(p));
}

/** null なら画像を外す */
export async function saveAvatar(image: Blob | null) {
  setAccount(await (await connect()).saveAvatar(image));
}

export async function changePassword(current: string, next: string) {
  await (await connect()).changePassword?.(current, next);
}

export async function members(): Promise<Member[]> {
  const all = await (await connect()).members();
  state.members = all.map((m) => m.name);
  idb.kvSet("members", state.members);
  notify();
  return all;
}

/** 別のタブで、だれかがログインした。前の人のまま書き続けると、書いた人の名前が食い違う */
export const onOtherLogin = (fn: () => void) => addEventListener("storage", (e) => void (e.key === LAST_KEY && e.newValue && fn()));
