import { createTransport } from "nodemailer";

/** 社内のメールサーバーで、管理者へ送る */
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

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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
      // 失敗は、全員が見るホームにも出る。宛先は出さない
      throw new Error(`メールを送れません: ${String(e instanceof Error ? e.message : e).replaceAll(cfg.to, "（宛先）").slice(0, 200)}`, { cause: e });
    }
  };
}

/** .env から読む。送り先（ADMIN_MAIL）が無ければ null（使わない）、足りなければ何が足りないかを返す */
export function mailConfig(env: Record<string, string | undefined>): MailConfig | { missing: string } | null {
  const to = env.ADMIN_MAIL?.trim();
  if (!to) return null;
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to)) return { missing: "ADMIN_MAIL（name@… の形のアドレス1つ）" };
  const { SMTP_HOST: host, SMTP_FROM: from } = env;
  if (!host || !from) return { missing: [host ? "" : "SMTP_HOST", from ? "" : "SMTP_FROM"].filter(Boolean).join("・") };
  return { host, port: Number(env.SMTP_PORT || 25), tls: env.SMTP_TLS === "off" ? "off" : "auto", user: env.SMTP_USER || undefined, password: env.SMTP_PASSWORD, from, to };
}

/** 利用者がノートを開く時の先頭。PUBLIC_URL が無ければ、TLS_HOSTS の最初の名前と外側のポートから作る */
export function publicOrigin(env: Record<string, string | undefined>): string | null {
  const http = env.HTTPS === "0";
  const host = env.TLS_HOSTS?.split(",")[0]?.trim();
  const port = http ? env.HOST_PORT || env.PORT || "8080" : env.PUBLIC_HTTPS_PORT || env.HTTPS_PORT || "8443";
  const url = env.PUBLIC_URL || (host ? `${http ? "http" : "https"}://${host}:${port}` : "");
  return URL.canParse(url) && /^https?:/.test(url) ? new URL(url).origin : null;
}
