import { createTransport } from "nodemailer";
import { daysLeft, dueLabel } from "../../shared/due.ts";
import type { DueItem, DueList } from "./list.ts";

/** 社内のメールサーバーで、Teams のチャネルのメールアドレスや、管理者へ送る */
export type MailConfig = {
  host: string;
  port: number;
  /** auto はメールサーバーが対応していれば暗号化する。off は、証明書を確かめられない社内サーバー向け */
  tls: "auto" | "off";
  user?: string;
  password?: string;
  from: string;
  to: string;
};
export type Mail = { subject: string; text: string; html: string };
export type SendMail = (mail: Mail) => Promise<void>;

const MAX_ITEMS = 40;
const cut = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join("")}…` : s);
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 送る1通。origin はノートを開く時の先頭で、無ければリンクを付けない */
export function dueMail(list: DueList, origin: string | null, now: Date): Mail {
  const nextDay = daysLeft(list.until, now) === 1;
  const sections: { title: string; items: DueItem[]; color: string; dates: boolean }[] = [
    { title: "今日まで", items: list.today, color: "#c4314b", dates: false },
    { title: nextDay ? "明日まで" : `次の営業日 ${dueLabel(list.until, now)}まで`, items: list.next, color: "#242424", dates: !nextDay },
    { title: "期限を過ぎています", items: list.over, color: "#8a5a00", dates: true },
  ];
  const text: string[] = [];
  const html: string[] = [];
  let room = MAX_ITEMS;
  let rest = 0;
  for (const s of sections) {
    const shown = s.items.slice(0, room);
    room -= shown.length;
    rest += s.items.length - shown.length;
    if (!shown.length) continue;
    text.push(`■ ${s.title}`);
    html.push(`<p><b style="color:${s.color}">${esc(s.title)}</b></p><ul>`);
    for (const i of shown) {
      const what = cut(i.text, 100);
      const owners = i.owners.length ? i.owners.join("、") : "担当なし";
      const notes = [s.dates ? dueLabel(i.at, now) : "", cut(i.page.title.trim() || "無題", 40)].filter(Boolean).join("・");
      const url = origin && `${origin}/p/${i.page.id}`;
      text.push(`・${what}　【${owners}】　${notes}`, ...(url ? [`  ${url}`] : []));
      html.push(`<li>${url ? `<a href="${esc(url)}">${esc(what)}</a>` : esc(what)}　<b>${esc(owners)}</b>　${esc(notes)}</li>`);
    }
    text.push("");
    html.push("</ul>");
  }
  if (!html.length) {
    text.push("期限の近いやることはありません。サクノとつながりました。");
    html.push("<p>期限の近いやることはありません。サクノとつながりました。</p>");
  }
  if (rest) {
    text.push(`ほか ${rest} 件は、サクノの「やること」で見られます。`);
    html.push(`<p>ほか ${rest} 件は、サクノの「やること」で見られます。</p>`);
  }
  if (origin) {
    text.push(`やることを開く: ${origin}/tasks`);
    html.push(`<p><a href="${esc(origin)}/tasks">やることを開く</a></p>`);
  }
  const counts = [["今日まで", list.today.length], ["次の営業日まで", list.next.length], ["過ぎた物", list.over.length]].flatMap(([name, n]) => (n ? [`${name} ${n}件`] : []));
  return { subject: `やることの期限 ${now.getMonth() + 1}/${now.getDate()}${counts.length ? `（${counts.join("・")}）` : ""}`, text: text.join("\n"), html: html.join("\n") };
}

/** 送り終えたか分からない失敗。もう一度送ると二重に届くかもしれない */
export class UnsureError extends Error {}

export function mailSender(cfg: MailConfig, waitMs = 60_000): SendMail {
  const transport = createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    ignoreTLS: cfg.tls === "off",
    // パスワードを暗号化せずに流さない
    requireTLS: !!cfg.user && cfg.port !== 465,
    ...(cfg.user ? { auth: { user: cfg.user, pass: cfg.password ?? "" } } : {}),
    connectionTimeout: waitMs,
    greetingTimeout: waitMs,
    socketTimeout: waitMs,
  });
  return async (mail) => {
    try {
      await transport.sendMail({ from: cfg.from, to: cfg.to, headers: { "Auto-Submitted": "auto-generated" }, ...mail });
    } catch (e) {
      if (e instanceof Error && "timeoutType" in e && e.timeoutType === "SOCKET_TIMEOUT") throw new UnsureError("メールサーバーから返事がありませんでした", { cause: e });
      // 失敗はホームにも出る。チャネルのアドレスは、知っている人が投稿できるので出さない
      throw new Error(`メールを送れません: ${String(e instanceof Error ? e.message : e).replaceAll(cfg.to, "（宛先）").slice(0, 200)}`, { cause: e });
    }
  };
}

/** .env から読む。name は送り先を書く項目。送り先が無ければ null（使わない）、足りなければ何が足りないかを返す */
export function mailConfig(env: Record<string, string | undefined>, name = "TEAMS_CHANNEL_MAIL"): MailConfig | { missing: string } | null {
  const to = env[name]?.trim();
  if (!to) return null;
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to)) return { missing: `${name}（name@… の形のアドレス1つ）` };
  const { SMTP_HOST: host, SMTP_FROM: from } = env;
  if (!host || !from) return { missing: [host ? "" : "SMTP_HOST", from ? "" : "SMTP_FROM"].filter(Boolean).join("・") };
  return { host, port: Number(env.SMTP_PORT || 25), tls: env.SMTP_TLS === "off" ? "off" : "auto", user: env.SMTP_USER || undefined, password: env.SMTP_PASSWORD, from, to };
}
