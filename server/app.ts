import { join } from "node:path";
import { Hono } from "hono";
import { accountRoutes } from "./accounts/routes.ts";
import type { Db } from "./db.ts";
import { fileRoutes } from "./files/routes.ts";
import { compress } from "./http/compress.ts";
import { allowedHost, hostName, ownOrigin } from "./http/hosts.ts";
import { oldPage } from "./http/oldScreens.ts";
import { appVersion, staticRoutes } from "./http/static.ts";
import type { Env } from "./http/user.ts";
import type { Hub } from "./live.ts";
import { serverStatus, type StatusConfig } from "./ops/status.ts";
import { pageRoutes } from "./pages/routes.ts";
import { readRoutes } from "./reads/routes.ts";

/** HTTPS の情報。httpsPort は利用者がつなぐ番号（http の画面がここへ移る）、caCert はローカル CA の証明書（配布用） */
export type TlsInfo = { httpsPort: number; caCert: string | null };

export function createApp(db: Db, hub: Hub, dataDir: string, staticDir: string | null, tls: TlsInfo | null = null, status: StatusConfig | null = null, hosts: () => string[] = () => []) {
  const app = new Hono<Env>();
  app.use(async (c, next) => {
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    if (!allowedHost(host, hosts())) {
      const name = hostName(host).replace(/[^\w.:-]/g, "");
      console.warn(`[host] 設定に無い名前で開かれたので断りました: ${name}`);
      // 503 にするのは、設定を直した後に、ブラウザに残った送り残しが自動で送り直されるようにするため
      return c.text(`「${name}」という名前では開けません。\n管理者の方へ: この名前で使う時は、サーバーの .env の TLS_HOSTS に ${name} を足して再起動してください。`, 503);
    }
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !ownOrigin(c.req.header("origin"), host, hosts())) return c.json({ error: "origin" }, 403);
    return next();
  });
  app.use(compress());

  // http の画面から https 側へ問い合わせて「証明書が信頼されているか」を確かめるので、ここだけ別オリジンから読めるようにする
  app.get("/api/health", (c) => {
    c.header("access-control-allow-origin", "*");
    return c.json({ ok: true, seq: db.seq, https: tls?.httpsPort ?? null });
  });

  // ローカル CA の証明書。各 PC・スマホに1回入れると、警告なしで https になる
  app.get("/ca.crt", (c) => {
    if (!tls?.caCert) return c.text("ローカル CA は使っていません（会社の証明書を設定済み、または HTTPS=0）", 404);
    return c.body(tls.caCert, 200, { "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="light-notes-ca.crt"', "cache-control": "no-cache" });
  });

  // 配っている画面の版。開いたままの古い画面が、同期のついでに新しい版に気付けるようにする
  const version = staticDir ? appVersion(join(staticDir, "index.html")) : null;
  app.use("/api/pages", async (c, next) => {
    if (version) c.header("x-app-version", version);
    return next();
  });

  accountRoutes(app, db); // ここから下は、ログインした人だけ

  app.get("/api/names", (c) => c.json(db.names()));
  app.get("/api/status", (c) => (status ? c.json(serverStatus(db, status)) : c.notFound()));

  app.get("/api/pages", (c) => {
    const { pages, ...rest } = db.changes(Number(c.req.query("since") ?? 0) || 0);
    return c.json({ pages: pages.map(oldPage), ...rest });
  });

  pageRoutes(app, db, hub, dataDir);
  readRoutes(app, db, hub);
  fileRoutes(app, db, dataDir);
  if (staticDir) staticRoutes(app, staticDir);
  return app;
}
