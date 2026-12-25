import { type AddressInfo, createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { Db } from "../server/db.ts";
import { dueMail, type Mail, type MailConfig, mailConfig, mailSender, UnsureError } from "../server/due/mail.ts";
import { dueList } from "../server/due/list.ts";
import { dueNotifier, publicOrigin } from "../server/due/notify.ts";
import { settingsText } from "../server/ops/settings.ts";
import { serverStatus } from "../server/ops/status.ts";
import type { Page } from "../shared/types.ts";

const page = (id: string, body: string, title = id, folder: string | null = null): Page => ({ id, title, body, folder, pinned: false, etag: "1", updatedBy: "鈴木", createdAt: 0, updatedAt: 0 });
const texts = (items: { text: string }[]) => items.map((i) => i.text);
const FRI = new Date(2026, 11, 25, 9, 5);
const MON = new Date(2026, 11, 28, 9, 5);
const quiet = { info() {}, warn() {} } as unknown as Console;

function setup(fail: (Error | null)[] = []) {
  const db = new Db(":memory:");
  const sent: Mail[] = [];
  const add = (id: string, title: string, body: string) => db.save({ id, title, body, folder: null, pinned: false, createdAt: 0 }, null, "鈴木");
  const send = async (mail: Mail) => {
    sent.push(mail);
    const e = fail.shift();
    if (e) throw e;
  };
  return { db, sent, add, n: dueNotifier(db, { hour: 9, origin: "https://notes.example:8443" }, send, quiet) };
}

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
const cfg = (port: number): MailConfig => ({ host: "127.0.0.1", port, tls: "auto", from: "notes@example.co.jp", to: "secret@jp.teams.ms" });

describe("やることの期限を Teams に知らせる", () => {
  it("今日・次の営業日まで・過ぎた物に分ける。済み・期限なし・先の物・テンプレートは載せない", () => {
    const body = ["- [ ] 今日 〆12/25", "- [ ] 土曜 〆12/26", "- [ ] 月曜 〆12/28", "- [ ] 先 〆2027/1/4", "- [ ] 昨日 〆12/24", "- [ ] 前から 〆12/22", "- [x] 済み 〆12/25", "- [ ] 期限なし"].join("\n");
    const l = dueList([page("A", body), page("T", "- [ ] 型 〆12/25", "型", "テンプレート")], [], FRI);
    expect([texts(l.today), texts(l.next), texts(l.over)]).toEqual([["今日"], ["土曜", "月曜"], ["昨日"]]);
  });

  it("過ぎた物は、週の最初の営業日には全部載せる", () => {
    expect(texts(dueList([page("A", "- [ ] 前から 〆12/22\n- [ ] 土曜 〆12/26")], [], MON).over)).toEqual(["前から", "土曜"]);
    // 月曜が祝日（成人の日）なら火曜
    expect(texts(dueList([page("A", "- [ ] 前から 〆2027/1/5")], [], new Date(2027, 0, 12, 9))!.over)).toEqual(["前から"]);
    expect(dueList([page("A", "- [ ] 前から 〆2027/1/5")], [], new Date(2027, 0, 13, 9)).over).toEqual([]);
  });

  it("実行した手順書は、写しの方だけを載せる", () => {
    const run = page("R", "---\ntype: 作業記録\nresource: /p/M\n---\n- [ ] 配る 〆12/25", "実行");
    expect(dueList([page("M", "- [ ] 配る 〆12/25"), run], [], FRI).today.map((i) => i.page.id)).toEqual(["R"]);
  });

  it("担当者とページへのリンクを載せ、記号はそのまま見えるようにする", () => {
    const l = dueList([page("A", "- [ ] a_b <b>x</b> & y @佐藤 〆12/25\n- [ ] だれか 〆12/25", "定例 <1>")], ["佐藤"], FRI);
    const m = dueMail(l, "https://n:8443", FRI);
    expect(m.subject).toBe("やることの期限 12/25（今日まで 2件）");
    expect(m.html).toContain('<a href="https://n:8443/p/A">');
    expect(m.html).toContain("定例 &lt;1&gt;");
    expect(m.html).not.toMatch(/<1>|<b>x/);
    expect(m.text).toMatch(/【佐藤】[\s\S]*【担当なし】/);
    expect(dueMail(l, null, FRI).html).not.toContain("<a ");
  });

  it("多すぎる時は40件にして、残りの件数を出す", () => {
    const l = dueList([page("A", Array.from({ length: 50 }, (_, i) => `- [ ] 件${i} 〆12/25`).join("\n"))], [], FRI);
    expect(dueMail(l, null, FRI).html.match(/<li>/g)).toHaveLength(40);
    expect(dueMail(l, null, FRI).text).toContain("ほか 10 件");
  });

  it("営業日の決めた時刻から、1日1回だけ送る", async () => {
    const { n, add, sent } = setup();
    add("A", "定例", "- [ ] 送る 〆12/25");
    expect(n.due(new Date(2026, 11, 25, 8, 59))).toBe(false);
    expect(n.due(new Date(2026, 11, 26, 9))).toBe(false);
    expect(n.due(new Date(2026, 11, 25, 18))).toBe(false);
    expect(n.due(FRI)).toBe(true);
    expect(await n.run(FRI)).toBe(true);
    expect(n.due(FRI)).toBe(false);
    expect(n.due(MON)).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("該当が無ければ送らない。初めての時だけ、つながったことを知らせる", async () => {
    const { n, sent } = setup();
    expect(await n.run(FRI)).toBe(true);
    expect(sent[0]!.text).toContain("つながりました");
    expect(await n.run(MON)).toBe(false);
    expect(n.due(MON)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("失敗したらやり直し、管理者に知らせる。届いたか分からない時は二重に送らない", async () => {
    const { n, db } = setup([new Error("メールを送れません: 550"), new UnsureError("返事がありませんでした")]);
    const warnings = async () => (await serverStatus(db, { dataDir: "/", backupDir: null, keepDays: 0, startedAt: 0, teamsDue: true })).warnings.join();
    await expect(n.run(FRI)).rejects.toThrow("550");
    expect(n.due(FRI)).toBe(true);
    expect(await warnings()).toContain("Teams へ期限を知らせられませんでした");
    await expect(n.run(FRI)).rejects.toThrow("返事");
    expect(n.due(FRI)).toBe(false);
    await n.run(MON);
    expect(await warnings()).not.toContain("期限");
  });

  it("メールサーバーへ、宛先・差出人・日本語の件名を付けて渡す", async () => {
    const s = await smtp(ok);
    await mailSender(cfg(s.port))({ subject: "やることの期限", text: "本文", html: "<p>本文</p>" });
    s.close();
    const all = s.got.join("\n");
    expect(all).toMatch(/MAIL FROM:<notes@example\.co\.jp>[\s\S]*RCPT TO:<secret@jp\.teams\.ms>/);
    expect(all).toContain(`Subject: =?UTF-8?B?${Buffer.from("やることの期限").toString("base64")}?=`);
  });

  it("断られた時の知らせに、チャネルのアドレスを出さない", async () => {
    const s = await smtp((c) => (c.startsWith("RCPT") ? "550 <secret@jp.teams.ms> rejected" : ok(c)));
    const e = await mailSender(cfg(s.port))({ subject: "x", text: "x", html: "x" }).catch((x: Error) => x);
    s.close();
    expect(String(e)).toContain("550");
    expect(String(e)).not.toContain("secret@");
  });

  it("本文を渡した後に返事が無ければ、届いたか分からないとみなす", async () => {
    const s = await smtp((c) => (c === "本文" ? null : ok(c)));
    await expect(mailSender(cfg(s.port), 300)({ subject: "x", text: "x", html: "x" })).rejects.toBeInstanceOf(UnsureError);
    s.close();
  });

  it("暗号化できない相手に、パスワードを送らない", async () => {
    const s = await smtp(ok);
    await expect(mailSender({ ...cfg(s.port), user: "u", password: "himitsu" })({ subject: "x", text: "x", html: "x" })).rejects.toThrow();
    s.close();
    expect(s.got.join()).not.toContain("AUTH");
  });

  it("設定を読み、足りない項目を伝える。秘密は控えに書かない", () => {
    expect(mailConfig({})).toBeNull();
    expect(mailConfig({ TEAMS_CHANNEL_MAIL: "a@b.ms" })).toEqual({ missing: "SMTP_HOST・SMTP_FROM" });
    expect(mailConfig({ TEAMS_CHANNEL_MAIL: "a@b.ms, c@d.ms", SMTP_HOST: "h", SMTP_FROM: "f@x" })).toHaveProperty("missing");
    expect(mailConfig({ TEAMS_CHANNEL_MAIL: "a@b.ms", SMTP_HOST: "h", SMTP_FROM: "f@x" })).toMatchObject({ port: 25, tls: "auto" });
    const saved = settingsText({ TEAMS_CHANNEL_MAIL: "a@b.ms", SMTP_PASSWORD: "himitsu", SMTP_HOST: "mail.local" });
    expect(saved).toContain("SMTP_HOST=mail.local");
    expect(saved).not.toMatch(/a@b|himitsu/);
  });

  it("開く URL を設定から作る", () => {
    expect(publicOrigin({ TLS_HOSTS: "notes.local,10.0.0.1", PUBLIC_HTTPS_PORT: "443" })).toBe("https://notes.local");
    expect(publicOrigin({ PUBLIC_URL: "https://a.example/x" })).toBe("https://a.example");
    expect(publicOrigin({})).toBeNull();
  });
});
