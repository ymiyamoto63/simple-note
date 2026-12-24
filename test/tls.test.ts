import { X509Certificate } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { connect } from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { httpsRedirect } from "../server/http/redirect.ts";
import { ensureLocalCerts } from "../server/http/tls.ts";
import { httpsUrl, isLocal } from "../src/kit/https.ts";

const dir = mkdtempSync(join(tmpdir(), "tls-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("ローカル CA の証明書", () => {
  const hosts = ["notes.example.local", "192.168.1.10", "::1", "localhost"];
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
    const b = ensureLocalCerts(dir, [...hosts, "notes2.example.local"], now);
    expect(b.generated).toBe(true);
    expect(b.ca).toBe(a.ca);
    expect(new X509Certificate(b.cert).checkHost("notes2.example.local")).toBe("notes2.example.local");
  });

  it("期限の30日前を過ぎたら作り直す", () => {
    const a = ensureLocalCerts(dir, hosts, now);
    const later = new Date(new Date(new X509Certificate(a.cert).validTo).getTime() - 10 * 86_400_000);
    const b = ensureLocalCerts(dir, hosts, later);
    expect(b.generated).toBe(true);
    expect(b.notAfter.getTime()).toBeGreaterThan(a.notAfter.getTime());
  });

  it("CA を信頼したクライアントと実際に TLS でつながる", async () => {
    const t = ensureLocalCerts(dir, hosts, new Date());
    const server = createServer({ key: t.key, cert: t.cert }, (_req, res) => res.end("ok"));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const ok = await new Promise<boolean>((resolve, reject) => {
      const s = connect({ host: "127.0.0.1", port, servername: "notes.example.local", ca: t.ca! }, () => {
        resolve(s.authorized);
        s.end();
      });
      s.on("error", reject);
    });
    server.close();
    expect(ok).toBe(true);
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
