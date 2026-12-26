import { generateKeyPairSync, X509Certificate } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { connect } from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { httpsRedirect } from "../server/http/redirect.ts";
import { ensureLocalCerts } from "../server/http/tls.ts";
import { httpsUrl, isLocal } from "../src/kit/https.ts";

/** 名前を絞る前の版（2026-12-26 まで）が作った CA。鍵は使わないので、テストで別の物を作る */
const OLD_CA = `-----BEGIN CERTIFICATE-----
MIIBzTCCAXKgAwIBAgIQA6zpQ09aXI6jP9jf0WI/1zAKBggqhkjOPQQDAjA0MTIw
MAYDVQQDDCnjgrXjgq/jg44g44Ot44O844Kr44OrIENBICh2bSAyMDI2LTEyLTI2
KTAeFw0yNjEyMjYwNTU1MjZaFw00NjEyMjEwNjU1MjZaMDQxMjAwBgNVBAMMKeOC
teOCr+ODjiDjg63jg7zjgqvjg6sgQ0EgKHZtIDIwMjYtMTItMjYpMFkwEwYHKoZI
zj0CAQYIKoZIzj0DAQcDQgAEO50lt+5dd8w7D+Hdau+s1ruM1B70hl2C3fejxu5X
8H4B6cb+sODJfxnxO/m9DO6v2k03G30dbFHD/1RRdK2fk6NmMGQwEgYDVR0TAQH/
BAgwBgEB/wIBADAOBgNVHQ8BAf8EBAMCAYYwHQYDVR0OBBYEFCS3BokSJTav1Lcu
lbmti9O2f2BRMB8GA1UdIwQYMBaAFCS3BokSJTav1Lculbmti9O2f2BRMAoGCCqG
SM49BAMCA0kAMEYCIQCSg+dmOSV+XpX7nI4nAbCVJ3QQyOjGYxlNdr5nUJQOngIh
AO7xgEq3jjDQYbgClrUAoUR3bHfd2xs1HeMb2hUDhPZw
-----END CERTIFICATE-----
`;

const dir = mkdtempSync(join(tmpdir(), "tls-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("ローカル CA の証明書", () => {
  const hosts = "notes.example.local,192.168.1.10";
  const now = new Date("2026-12-20T00:00:00Z");

  it("CA とサーバー証明書を作り、CA で検証できる", () => {
    const t = ensureLocalCerts(dir, hosts, now);
    expect(t.generated).toBe(true);
    const ca = new X509Certificate(t.ca!);
    const x = new X509Certificate(t.cert);
    expect(ca.ca).toBe(true);
    expect(x.ca).toBe(false);
    expect(x.checkIssued(ca)).toBe(true);
    expect(x.verify(ca.publicKey)).toBe(true);
    expect(x.checkHost("notes.example.local")).toBe("notes.example.local");
    expect(x.checkIP("192.168.1.10")).toBe("192.168.1.10");
    expect(x.checkHost("other.example.local")).toBeUndefined();
    expect(x.subject).toBe("CN=notes.example.local");
    // Apple 製品の上限（825日）以内
    expect(new Date(x.validTo).getTime() - now.getTime()).toBeLessThanOrEqual(825 * 86_400_000);
  });

  it("2回目は作り直さない。名前が変わったらサーバー証明書だけ作り直し、CA は同じ", () => {
    const a = ensureLocalCerts(dir, hosts, now);
    expect(a.generated).toBe(false);
    const b = ensureLocalCerts(dir, `${hosts},b.notes.example.local`, now);
    expect(b.generated).toBe(true);
    expect(b.ca).toBe(a.ca);
    expect(new X509Certificate(b.cert).checkHost("b.notes.example.local")).toBe("b.notes.example.local");
  });

  it("期限の30日前を過ぎたら作り直す", () => {
    const a = ensureLocalCerts(dir, hosts, now);
    const later = new Date(new Date(new X509Certificate(a.cert).validTo).getTime() - 10 * 86_400_000);
    const b = ensureLocalCerts(dir, hosts, later);
    expect(b.generated).toBe(true);
    expect(b.notAfter.getTime()).toBeGreaterThan(a.notAfter.getTime());
  });

  it("CA を信頼したクライアントと実際に TLS でつながる", async () => {
    expect(await visit(ensureLocalCerts(dir, hosts), "notes.example.local")).toBe("ok");
  });
});

/** この証明書のサーバーを、CA を信頼したブラウザの代わりに開く。断られたら理由を返す */
async function visit(t: { key: string; cert: string; ca: string | null }, servername: string): Promise<string> {
  const server = createServer({ key: t.key, cert: t.cert }, (_req, res) => res.end("ok"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const result = await new Promise<string>((resolve) => {
    const s = connect({ host: "127.0.0.1", port, servername, ca: t.ca ?? "" }, () => {
      resolve("ok");
      s.end();
    });
    s.on("error", (e) => resolve(e.message));
  });
  server.close();
  return result;
}

describe("ローカル CA が証明できる名前の制限", () => {
  const fresh = () => mkdtempSync(join(dir, "ca-"));
  const LOOPBACK = ["0:0:0:0:0:0:0:1", "127.0.0.1", "localhost"];

  it("TLS_HOSTS に書いた名前と、この機械自身だけ。機械の名前や IP は入れない", () => {
    const t = ensureLocalCerts(fresh(), "Sakuno.local, 192.168.1.10,*.notes.example.co.jp");
    expect(t.caLimit).toEqual([...LOOPBACK, "192.168.1.10", "notes.example.co.jp", "sakuno.local"].sort());
    expect(t.hosts.sort()).toEqual([...LOOPBACK, "*.notes.example.co.jp", "192.168.1.10", "sakuno.local"].sort());
    expect(t.outside).toEqual([]);
  });

  it("秘密鍵が漏れて、ほかのサイトの証明書を作られても、CA を入れた端末は断る", async () => {
    const d = fresh();
    const real = ensureLocalCerts(d, "sakuno.local");
    // 盗んだ鍵で bank.example の証明書を作る。制限の印を読めなくした CA を渡し、作る側の確認をすり抜ける
    const thief = fresh();
    copyFileSync(join(d, "ca.key"), join(thief, "ca.key"));
    const der = Buffer.from(new X509Certificate(real.ca!).raw);
    der[der.indexOf(Buffer.from([0x55, 0x1d, 0x1e])) + 2] = 0x63;
    writeFileSync(join(thief, "ca.crt"), `-----BEGIN CERTIFICATE-----\n${der.toString("base64")}\n-----END CERTIFICATE-----\n`);
    const fake = ensureLocalCerts(thief, "bank.example");
    expect(fake.hosts).toContain("bank.example");
    expect(new X509Certificate(fake.cert).verify(new X509Certificate(real.ca!).publicKey)).toBe(true);
    expect(await visit({ ...fake, ca: real.ca }, "bank.example")).toMatch(/permitted subtree/);
    expect(await visit(real, "sakuno.local")).toBe("ok");
  });

  it("後から足した名前は証明書に入れずに知らせ、CA は変えない", () => {
    const d = fresh();
    const a = ensureLocalCerts(d, "sakuno.local");
    const b = ensureLocalCerts(d, "sakuno.local,192.168.1.20");
    expect(b.ca).toBe(a.ca);
    expect(b.outside).toEqual(["192.168.1.20"]);
    expect(b.cert).toBe(a.cert);
  });

  it("TLS_HOSTS が空のまま作った CA は、名前が書かれたら作り直す", () => {
    const d = fresh();
    const a = ensureLocalCerts(d, "");
    expect(ensureLocalCerts(d, undefined).ca).toBe(a.ca);
    const b = ensureLocalCerts(d, "sakuno.local");
    expect(b.ca).not.toBe(a.ca);
    expect(b.caLimit).toContain("sakuno.local");
    expect(new X509Certificate(b.cert).checkIssued(new X509Certificate(b.ca!))).toBe(true);
    expect(ensureLocalCerts(d, "sakuno.local,other.local").ca).toBe(b.ca);
  });

  it("書き方の違う名前は CA に書き込まない", () => {
    const t = ensureLocalCerts(fresh(), "https://sakuno.local:8443,sakuno.local");
    expect(t.caLimit).toEqual([...LOOPBACK, "sakuno.local"].sort());
    expect(t.outside).toEqual(["https://sakuno.local:8443"]);
  });

  it("絞る前に作った CA は、そのまま使い続ける", () => {
    const d = fresh();
    writeFileSync(join(d, "ca.key"), generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }));
    writeFileSync(join(d, "ca.crt"), OLD_CA);
    const t = ensureLocalCerts(d, "sakuno.local,192.168.1.20");
    expect(t.ca).toBe(OLD_CA);
    expect(t.caLimit).toBeNull();
    expect(t.outside).toEqual([]);
    expect(t.hosts).toEqual(expect.arrayContaining(["sakuno.local", "192.168.1.20"]));
  });
});

describe("http → https の転送", () => {
  const req = (path: string, headers: Record<string, string>, method = "GET") => new Request(`http://notes:8080${path}`, { method, headers: { host: "notes:8080", ...headers } });

  it("画面の表示だけ https へ 308 で移す", () => {
    const r = httpsRedirect(req("/p/abc?x=1", { "sec-fetch-mode": "navigate" }), 8443);
    expect(r?.status).toBe(308);
    expect(r?.headers.get("location")).toBe("https://notes:8443/p/abc?x=1");
    expect(httpsRedirect(req("/", { "sec-fetch-mode": "navigate" }), 443)?.headers.get("location")).toBe("https://notes/");
  });

  it("API・アセット・Service Worker の取得・CA 証明書はそのまま答える", () => {
    expect(httpsRedirect(req("/api/pages", { "sec-fetch-mode": "cors" }), 8443)).toBeNull();
    expect(httpsRedirect(req("/", { "sec-fetch-mode": "same-origin" }), 8443)).toBeNull(); // SW が裏で取りに来る index.html
    expect(httpsRedirect(req("/ca.crt", { "sec-fetch-mode": "navigate" }), 8443)).toBeNull();
    expect(httpsRedirect(req("/f/x.png", { "sec-fetch-mode": "navigate" }), 8443)).toBeNull();
    expect(httpsRedirect(req("/api/pages/x", { "sec-fetch-mode": "navigate" }, "PUT"), 8443)).toBeNull();
  });

  it("Sec-Fetch-Mode を送らない古いブラウザは Accept で判断する", () => {
    expect(httpsRedirect(req("/", { accept: "text/html,*/*" }), 8443)?.status).toBe(308);
    expect(httpsRedirect(req("/", { accept: "*/*" }), 8443)).toBeNull();
  });

  it("画面側: 移り先の URL と localhost の扱い", () => {
    expect(httpsUrl({ hostname: "192.168.1.10", pathname: "/p/a", search: "?q=1", hash: "#見出し" }, 8443)).toBe("https://192.168.1.10:8443/p/a?q=1#見出し");
    expect(isLocal("localhost")).toBe(true);
    expect(isLocal("notes")).toBe(false);
  });
});
