import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, existsSync, renameSync, rmSync, writeFileSync, statSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { Hono } from "hono";
import { compress } from "./compress.ts";
import { removeFile } from "./files.ts";
import { allowedHost, hostName, ownOrigin } from "./hosts.ts";
import type { Db } from "./db.ts";
import { normalizeWorkspace } from "../shared/frontmatter.ts";
import { serverStatus, type StatusConfig } from "./status.ts";

/** 変更の合図を配る先（WebSocket の集まり）。テストでは空の実装を渡す */
export type Hub = { broadcast(msg: unknown, exceptId?: string): void };

const MAX_FILE = 100 * 1024 * 1024;
const MAX_BODY = 2 * 1024 * 1024;
const FILE_NAME = /^[0-9a-f]{32}(\.[a-z0-9]{1,8})?$/;
const SAFE_EXT = /^\.[a-z0-9]{1,8}$/;

const decoded = (h: string | undefined) => {
  try {
    return decodeURIComponent(h ?? "");
  } catch {
    return "";
  }
};
export const userName = (s: string) => s.trim().slice(0, 40) || "名無し";
/** 認証は無い。誰が書いたかは、各自がブラウザで入れた名前をそのまま信じる */
export const who = (h: string | undefined) => userName(decoded(h));

/** HTTPS の情報。httpsPort は利用者がつなぐ番号（http の画面がここへ移る）、caCert はローカル CA の証明書（配布用） */
export type TlsInfo = { httpsPort: number; caCert: string | null };

export function createApp(db: Db, hub: Hub, dataDir: string, staticDir: string | null, tls: TlsInfo | null = null, status: StatusConfig | null = null, hosts: () => string[] = () => []) {
  const filesDir = join(dataDir, "files");
  mkdirSync(filesDir, { recursive: true });
  const app = new Hono();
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

  // 同じ名前の人がいないか、名前を決める時に確かめる
  app.get("/api/names", (c) => c.json(db.names()));
  app.get("/api/status", (c) => (status ? c.json(serverStatus(db, status)) : c.notFound()));

  // 配っている画面の版。開いたままの古い画面が、同期のついでに新しい版に気付けるようにする
  const version = staticDir ? appVersion(join(staticDir, "index.html")) : null;
  app.get("/api/pages", (c) => {
    if (version) c.header("x-app-version", version);
    return c.json(db.changes(Number(c.req.query("since") ?? 0) || 0));
  });

  app.put("/api/pages/:id", async (c) => {
    const id = c.req.param("id");
    const text = await c.req.text();
    if (text.length > MAX_BODY) return c.json({ error: "too large" }, 413);
    const b = JSON.parse(text) as { title?: unknown; body?: unknown; folder?: unknown; pinned?: unknown; createdAt?: unknown; baseEtag?: unknown; keep?: unknown };
    if (!/^[0-9A-Za-z]{10,40}$/.test(id) || typeof b.title !== "string" || typeof b.body !== "string") return c.json({ error: "bad request" }, 400);
    const res = db.save(
      {
        id,
        title: b.title.slice(0, 300),
        body: b.body,
        folder: typeof b.folder === "string" ? normalizeWorkspace(b.folder) : null,
        pinned: !!b.pinned,
        createdAt: typeof b.createdAt === "number" ? b.createdAt : Date.now(),
      },
      typeof b.baseEtag === "string" ? b.baseEtag : null,
      who(c.req.header("x-user")),
      Date.now(),
      b.keep === true,
    );
    if (!res.ok) return c.json({ current: res.current }, 409);
    hub.broadcast({ type: "changed", pageId: id }, c.req.header("x-client"));
    return c.json({ etag: res.page.etag, itemId: id, updatedAt: res.page.updatedAt });
  });

  app.delete("/api/pages/:id", (c) => {
    const id = c.req.param("id");
    if (db.trash(id, who(c.req.header("x-user")))) hub.broadcast({ type: "changed", pageId: id }, c.req.header("x-client"));
    return c.body(null, 204);
  });

  app.get("/api/trash", (c) => c.json(db.listTrash()));
  app.post("/api/trash/:id/restore", (c) => {
    const p = db.restore(c.req.param("id"));
    if (!p) return c.json({ error: "not found" }, 404);
    hub.broadcast({ type: "changed", pageId: p.id }, c.req.header("x-client"));
    return c.json(p);
  });

  // ゴミ箱のページを、30日を待たずに完全に消す。このページだけで使っていた添付も消す
  app.delete("/api/trash/:id", (c) => {
    const id = c.req.param("id");
    const files = db.purgeOne(id);
    if (!files) return c.json({ error: "not found" }, 404);
    for (const name of files) removeFile(db, dataDir, name);
    console.info(`[purge] ${who(c.req.header("x-user"))} がゴミ箱のページ ${id} と添付 ${files.length} 件を完全に削除`);
    return c.body(null, 204);
  });

  // このページ（履歴も含む）で使っている添付
  app.get("/api/pages/:id/files", (c) => c.json(db.pageFiles(c.req.param("id"))));

  app.get("/api/pages/:id/versions", (c) => c.json(db.versions(c.req.param("id"))));
  app.post("/api/pages/:id/versions", async (c) => {
    const text = await c.req.text();
    if (text.length > MAX_BODY) return c.json({ error: "too large" }, 413);
    const b = JSON.parse(text) as { title?: unknown; body?: unknown };
    if (typeof b.title !== "string" || typeof b.body !== "string") return c.json({ error: "bad request" }, 400);
    return db.addVersion(c.req.param("id"), b.title.slice(0, 300), b.body, who(c.req.header("x-user"))) ? c.body(null, 204) : c.json({ error: "not found" }, 404);
  });
  app.get("/api/pages/:id/versions/:vid", (c) => {
    const v = db.version(c.req.param("id"), c.req.param("vid"));
    return v ? c.json(v) : c.json({ error: "not found" }, 404);
  });

  // 読んだ確認。押すたびにページの更新日時や履歴が動かないよう、本文には書かずに別に持つ
  const readsChanged = () => hub.broadcast({ type: "reads" });
  app.get("/api/reads", (c) => c.json(db.readAsks()));
  app.put("/api/reads/:id", async (c) => {
    const b = (await c.req.json().catch(() => null)) as { names?: unknown } | null;
    const names = Array.isArray(b?.names) ? [...new Set(b.names.filter((n): n is string => typeof n === "string" && !!n.trim()).map(userName))].slice(0, 300) : [];
    if (!names.length) return c.json({ error: "bad request" }, 400);
    if (!db.askRead(c.req.param("id"), who(c.req.header("x-user")), names)) return c.json({ error: "not found" }, 404);
    readsChanged();
    return c.body(null, 204);
  });
  app.delete("/api/reads/:id", (c) => {
    db.endRead(c.req.param("id"));
    readsChanged();
    return c.body(null, 204);
  });
  for (const method of ["PUT", "DELETE"] as const) {
    app.on(method, "/api/reads/:id/mark", (c) => {
      if (!db.markRead(c.req.param("id"), who(c.req.header("x-user")), method === "PUT")) return c.json({ error: "not found" }, 404);
      readsChanged();
      return c.body(null, 204);
    });
  }

  // 添付: 中身の sha256 がファイル名。同じ画像は何度貼っても1つ
  app.post("/api/files", async (c) => {
    const buf = Buffer.from(await c.req.arrayBuffer());
    if (!buf.length || buf.length > MAX_FILE) return c.json({ error: "size" }, 413);
    let ext = extname(decoded(c.req.header("x-filename")).trim()).toLowerCase();
    if (!SAFE_EXT.test(ext)) ext = "";
    const name = createHash("sha256").update(buf).digest("hex").slice(0, 32) + ext;
    const path = join(filesDir, name);
    if (!existsSync(path)) {
      // ディスクがいっぱいで途中までしか書けなかった物が、次から「保存済み」に見えないよう、書き終えてから名前を付ける
      const tmp = join(dataDir, `upload-${name}.tmp`);
      try {
        writeFileSync(tmp, buf);
        renameSync(tmp, path);
      } catch (e) {
        rmSync(tmp, { force: true });
        throw e;
      }
    }
    db.addFile(name, buf.length);
    return c.json({ url: `/f/${name}` });
  });

  // 間違えて貼った物を消すため。使っているページが残っていても消す（画面で確かめてから呼ぶ）
  app.delete("/api/files/:name", (c) => {
    const name = c.req.param("name");
    if (!FILE_NAME.test(name) || !existsSync(join(filesDir, name))) return c.json({ error: "not found" }, 404);
    removeFile(db, dataDir, name);
    console.info(`[files] ${who(c.req.header("x-user"))} が添付 ${name} を完全に削除`);
    return c.body(null, 204);
  });

  app.get("/f/:name", (c) => {
    const name = c.req.param("name");
    if (!FILE_NAME.test(name)) return c.notFound();
    const path = join(filesDir, name);
    if (!existsSync(path)) return c.notFound();
    const ext = extname(name);
    const type = MIME[ext] ?? "application/octet-stream";
    // 画面の中で開く PDF（?view=1）。スクリプトは PDF ビューアの中で動くだけで、このサイトには触れない。
    // 別の URL にするのは、ダウンロード用の返事を長くキャッシュしている端末でも開けるようにするため
    const view = ext === ".pdf" && c.req.query("view") === "1";
    const attachment = `attachment${downloadName(c.req.query("name"), ext)}`;
    return c.body(readFileSync(path), 200, {
      "content-type": type,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      // 画像以外はその場で開かずダウンロードさせる（HTML などを貼られても実行させない）
      ...(view ? { "content-disposition": "inline" } : type.startsWith("image/") && ext !== ".svg" ? {} : { "content-disposition": attachment, "content-security-policy": "sandbox" }),
    });
  });

  if (staticDir) {
    const root = resolve(staticDir);
    const index = () => readFileSync(join(root, "index.html"), "utf8");
    const isFile = (f: string) => f.startsWith(root + sep) && existsSync(f) && statSync(f).isFile();
    app.get("*", (c) => {
      const p = c.req.path;
      if (p.startsWith("/api/")) return c.notFound();
      const file = join(root, p);
      if (p !== "/" && isFile(file)) {
        const ext = extname(file);
        return c.body(readFileSync(file), 200, {
          "content-type": MIME[ext] ?? "application/octet-stream",
          "cache-control": p.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
        });
      }
      // /p/… などの深いリンクはアプリ本体を返す。拡張子付きで無ければ 404
      if (extname(p) || p.startsWith("/assets/")) return c.notFound();
      return c.html(index(), 200, { "cache-control": "no-cache" });
    });
  }
  return app;
}

/** 保存する時のファイル名。拡張子は必ず添付のものにする（別の種類のファイルに見せかけられないように） */
function downloadName(raw: string | undefined, ext: string) {
  let name = (raw ?? "").replace(/[\p{Cc}\p{Cf}\p{Cs}\\/:*?"<>|]/gu, "_").trim();
  if (ext && name.toLowerCase().endsWith(ext)) name = name.slice(0, -ext.length);
  name = [...name].slice(0, 100).join("").replace(/^[.\s]+|[.\s]+$/g, "");
  if (!name) return "";
  return `; filename*=UTF-8''${encodeURIComponent(name + ext).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}

/** ビルド時に index.html へ埋めた版（vite.config.ts の app-version） */
function appVersion(index: string) {
  return existsSync(index) ? (/<meta name="app-version" content="([^"]+)"/.exec(readFileSync(index, "utf8"))?.[1] ?? null) : null;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
  ".mp4": "video/mp4",
};

/**
 * http で来た画面の表示（アドレスバーから開いた時）だけを https へ移す。
 * API・アセット・sw.js などはそのまま答える。古い画面（Service Worker のキャッシュ）が
 * 送り残しを http のまま保存し、新しい画面に更新されてから自分で https へ移れるようにするため
 */
export function httpsRedirect(req: Request, httpsPort: number): Response | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const url = new URL(req.url);
  if (url.pathname === "/ca.crt" || url.pathname.startsWith("/api/") || url.pathname.startsWith("/f/") || url.pathname.startsWith("/assets/")) return null;
  const mode = req.headers.get("sec-fetch-mode");
  const navigate = mode ? mode === "navigate" : (req.headers.get("accept") ?? "").includes("text/html");
  if (!navigate) return null;
  const host = (req.headers.get("host") ?? url.host).replace(/:\d+$/, "");
  return new Response(null, { status: 308, headers: { location: `https://${host}${httpsPort === 443 ? "" : `:${httpsPort}`}${url.pathname}${url.search}` } });
}
