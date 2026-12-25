import { join } from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { accountRoutes } from "./accounts/routes.ts";
import type { Db } from "./db.ts";
import { fileRoutes, MAX_FILE } from "./files/routes.ts";
import { acceptsGzip, compress } from "./http/compress.ts";
import { allowedHost, hostName, ownOrigin } from "./http/hosts.ts";
import { oldPage } from "./http/oldScreens.ts";
import { appVersion, staticRoutes } from "./http/static.ts";
import type { Env } from "./http/user.ts";
import type { Hub } from "./live.ts";
import { type ErrorKind, screenErrorRoute } from "./ops/screenErrors.ts";
import { serverStatus, type StatusConfig } from "./ops/status.ts";
import { allPages } from "./pages/all.ts";
import { pageRoutes } from "./pages/routes.ts";
import { readRoutes } from "./reads/routes.ts";

/** HTTPS の情報。httpsPort は利用者がつなぐ番号（http の画面がここへ移る）、caCert はローカル CA の証明書（配布用） */
export type TlsInfo = { httpsPort: number; caCert: string | null };

/** 添付のほかの、届く物の大きさの上限。ページは約200万文字まで（pages/routes.ts）で、日本語は1文字3バイト */
const MAX_BODY = 8 * 1024 * 1024;
/** ログインする前の人が送れるのは、メールアドレスやパスワードだけ */
const MAX_SIGN_IN = 64 * 1024;

export function createApp(db: Db, hub: Hub, dataDir: string, staticDir: string | null, tls: TlsInfo | null = null, status: StatusConfig | null = null, hosts: () => string[] = () => [], onError: (kind: ErrorKind, message: string) => void = () => {}) {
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

  // 大きすぎる物は、メモリに読み込む前に断る
  const limit = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: "too large" }, 413) });
  const [signIn, file, other] = [limit(MAX_SIGN_IN), limit(MAX_FILE), limit(MAX_BODY)];
  app.use((c, next) => (c.req.path === "/api/accounts" || c.req.path === "/api/session" ? signIn : c.req.path === "/api/files" ? file : other)(c, next));

  app.onError((e, c) => {
    if (e instanceof HTTPException) return e.getResponse();
    console.error(`[error] ${c.req.method} ${c.req.path}`, e);
    onError("server", String(e));
    return c.text("Internal Server Error", 500);
  });

  // http の画面から https 側へ問い合わせて「証明書が信頼されているか」を確かめるので、ここだけ別オリジンから読めるようにする
  app.get("/api/health", (c) => {
    c.header("access-control-allow-origin", "*");
    return c.json({ ok: true, seq: db.seq, https: tls?.httpsPort ?? null });
  });

  // ローカル CA の証明書。各 PC・スマホに1回入れると、警告なしで https になる
  app.get("/ca.crt", (c) => {
    if (!tls?.caCert) return c.text("ローカル CA は使っていません（会社の証明書を設定済み、または HTTPS=0）", 404);
    return c.body(tls.caCert, 200, { "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="sakuno-ca.crt"', "cache-control": "no-cache" });
  });

  // 配っている画面の版。開いたままの古い画面が、同期のついでに新しい版に気付けるようにする
  const version = staticDir ? appVersion(join(staticDir, "index.html")) : null;
  app.use("/api/pages", async (c, next) => {
    if (version) c.header("x-app-version", version);
    return next();
  });

  accountRoutes(app, db); // ここから下は、ログインした人だけ

  app.get("/api/names", (c) => c.json(db.names()));
  app.get("/api/status", async (c) => (status ? c.json(await serverStatus(db, status)) : c.notFound()));
  screenErrorRoute(app, (message) => onError("screen", message));

  const all = allPages(db);
  app.get("/api/pages", async (c) => {
    const since = Number(c.req.query("since") ?? 0) || 0;
    if (since === 0 && acceptsGzip(c.req.header("accept-encoding"))) {
      return c.body(await all(), 200, { "content-type": "application/json", "content-encoding": "gzip", vary: "Accept-Encoding" });
    }
    const { pages, ...rest } = db.changes(since);
    return c.json({ pages: pages.map(oldPage), ...rest });
  });

  pageRoutes(app, db, hub, dataDir);
  readRoutes(app, db, hub);
  fileRoutes(app, db, dataDir);
  if (staticDir) staticRoutes(app, staticDir);
  return app;
}
