import { type AddressInfo, createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { type MailConfig, mailConfig, mailSender, publicOrigin } from "../server/ops/mail.ts";
import { settingsText } from "../server/ops/settings.ts";

/** 本物と同じやり取りをする、手元の小さなメールサーバー */
async function smtp(answer: (command: string) => string | null) {
  const got: string[] = [];
  const server = createServer((s) => {
    let data = false;
    let buf = "";
    s.on("error", () => {});
    s.write("220 test\r\n");
    s.on("data", (d) => {
      buf += d.toString();
      for (;;) {
        const end = data ? "\r\n.\r\n" : "\r\n";
        const at = buf.indexOf(end);
        if (at < 0) return;
        const line = buf.slice(0, at);
        buf = buf.slice(at + end.length);
        got.push(line);
        const r = answer(data ? "本文" : line);
        data = !data && line === "DATA";
        if (r) s.write(`${r}\r\n`);
      }
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { got, port: (server.address() as AddressInfo).port, close: () => server.close() };
}
const ok = (c: string) => (c === "DATA" ? "354 go" : c.startsWith("QUIT") ? "221 bye" : c === "STARTTLS" ? "502 no" : "250 ok");
const cfg = (port: number): MailConfig => ({ host: "127.0.0.1", port, tls: "auto", from: "notes@example.co.jp", to: "secret@example.co.jp" });

describe("管理者へのメール", () => {
  it("メールサーバーへ、宛先・差出人・日本語の件名を付けて渡す", async () => {
    const s = await smtp(ok);
    await mailSender(cfg(s.port))({ subject: "お知らせ", text: "本文", html: "<p>本文</p>" });
    s.close();
    const all = s.got.join("\n");
    expect(all).toMatch(/MAIL FROM:<notes@example\.co\.jp>[\s\S]*RCPT TO:<secret@example\.co\.jp>/);
    expect(all).toContain(`Subject: =?UTF-8?B?${Buffer.from("お知らせ").toString("base64")}?=`);
  });

  it("断られた時の知らせに、宛先を出さない", async () => {
    const s = await smtp((c) => (c.startsWith("RCPT") ? "550 <secret@example.co.jp> rejected" : ok(c)));
    const e = await mailSender(cfg(s.port))({ subject: "x", text: "x", html: "x" }).catch((x: Error) => x);
    s.close();
    expect(String(e)).toContain("550");
    expect(String(e)).not.toContain("secret@");
  });

  it("暗号化できない相手に、パスワードを送らない", async () => {
    const s = await smtp(ok);
    await expect(mailSender({ ...cfg(s.port), user: "u", password: "himitsu" })({ subject: "x", text: "x", html: "x" })).rejects.toThrow();
    s.close();
    expect(s.got.join()).not.toContain("AUTH");
  });

  it("設定を読み、足りない項目を伝える。秘密は控えに書かない", () => {
    expect(mailConfig({})).toBeNull();
    expect(mailConfig({ ADMIN_MAIL: "a@b.jp" })).toEqual({ missing: "SMTP_HOST・SMTP_FROM" });
    expect(mailConfig({ ADMIN_MAIL: "a@b.jp, c@d.jp", SMTP_HOST: "h", SMTP_FROM: "f@x" })).toHaveProperty("missing");
    expect(mailConfig({ ADMIN_MAIL: "a@b.jp", SMTP_HOST: "h", SMTP_FROM: "f@x" })).toMatchObject({ port: 25, tls: "auto" });
    const saved = settingsText({ ADMIN_MAIL: "a@b.jp", SMTP_PASSWORD: "himitsu", SMTP_HOST: "mail.local" });
    expect(saved).toContain("SMTP_HOST=mail.local");
    expect(saved).not.toContain("himitsu");
  });

  it("開く URL を設定から作る", () => {
    expect(publicOrigin({ TLS_HOSTS: "notes.local,10.0.0.1", PUBLIC_HTTPS_PORT: "443" })).toBe("https://notes.local");
    expect(publicOrigin({ PUBLIC_URL: "https://a.example/x" })).toBe("https://a.example");
    expect(publicOrigin({})).toBeNull();
  });
});
