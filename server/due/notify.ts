import { peopleOf } from "../../shared/people.ts";
import { dayOff } from "../../shared/holiday.ts";
import type { Db } from "../db.ts";
import { dueList } from "./list.ts";
import { dueMail, type SendMail, UnsureError } from "./mail.ts";

/**
 * やることの期限 → Teams のチャネル。営業日の決めた時刻以降に、1日1回だけ1通にまとめて送る。
 * 社内のサーバーから Teams を直接は呼べないので、チャネルのメールアドレスへ社内のメールサーバーから送る（mail.ts）。
 */
export type DueConfig = {
  /** 送り始める時刻（時） */
  hour: number;
  /** ノートを開く時の先頭（https://notes.example.local:8443）。無ければリンクを付けない */
  origin: string | null;
};

/** 送った日と、その日の失敗（kv の teams-due）。connected は、一度でも送れたか */
export type DueState = { day: string; done: boolean; error: string | null; connected: boolean };
export const DUE_STATE = "teams-due";

/** 止まっていて送れなかった分は、この時刻まで遅れて送る */
const LAST_HOUR = 18;

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export function dueNotifier(db: Db, cfg: DueConfig, send: SendMail, log = console) {
  const last = () => db.get<DueState>(DUE_STATE);
  let running = false;

  /** 今日の分をまだ送っておらず、営業日の決めた時刻を過ぎているか */
  function due(now = new Date()) {
    const s = last();
    const h = now.getHours();
    return h >= cfg.hour && h < Math.max(LAST_HOUR, cfg.hour + 1) && !dayOff(now) && !(s?.day === dayKey(now) && s.done);
  }

  /** 戻り値は送ったか。該当が無い日は送らない（初めての時だけ、つながったことを知らせる） */
  async function run(now = new Date()): Promise<boolean> {
    if (running) return false;
    running = true;
    const day = dayKey(now);
    const connected = last()?.connected ?? false;
    try {
      const { pages } = db.changes(0);
      const list = dueList(pages, peopleOf([...db.members().map((m) => ({ updatedBy: m.name })), ...pages]), now);
      const count = list.today.length + list.next.length + list.over.length;
      const needed = count > 0 || !connected;
      if (needed) {
        await send(dueMail(list, cfg.origin, now));
        log.info(`[teams-due] ${count} 件の期限を Teams のチャネルへ送信`);
      }
      db.set(DUE_STATE, { day, done: true, error: null, connected: true } satisfies DueState);
      return needed;
    } catch (e) {
      // 届いているかもしれない時は、二重に送らないよう、その日はやり直さない
      db.set(DUE_STATE, { day, done: e instanceof UnsureError, error: e instanceof Error ? e.message : String(e), connected } satisfies DueState);
      throw e;
    } finally {
      running = false;
    }
  }

  return { due, run };
}

/** 利用者がノートを開く時の先頭。PUBLIC_URL が無ければ、TLS_HOSTS の最初の名前と外側のポートから作る */
export function publicOrigin(env: Record<string, string | undefined>): string | null {
  const http = env.HTTPS === "0";
  const host = env.TLS_HOSTS?.split(",")[0]?.trim();
  const port = http ? env.HOST_PORT || env.PORT || "8080" : env.PUBLIC_HTTPS_PORT || env.HTTPS_PORT || "8443";
  const url = env.PUBLIC_URL || (host ? `${http ? "http" : "https"}://${host}:${port}` : "");
  return URL.canParse(url) && /^https?:/.test(url) ? new URL(url).origin : null;
}
