import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { serve } from "@hono/node-server";
import { WebSocketServer, type WebSocket } from "ws";
import { createApp, httpsRedirect, userName, type Hub } from "./app.ts";
import { backupJob } from "./backup.ts";
import { Db } from "./db.ts";
import { folderCopy } from "./folder-copy.ts";
import { graphClient } from "./graph.ts";
import { meetingImporter } from "./meetings.ts";
import { allowedHost, ownOrigin } from "./hosts.ts";
import { removeFile } from "./files.ts";
import { settingsText } from "./settings.ts";
import { sharepointCopy } from "./sharepoint.ts";
import { defaultHosts, ensureLocalCerts, loadCerts, type TlsFiles } from "./tls.ts";

/**
 * 社内サーバー1台で動く本体。docker compose up で起動する。
 *   - 画面（dist/）と API と WebSocket を https（HTTPS_PORT、既定 8443）で配る。
 *     http（PORT、既定 8080）は画面の表示を https へ転送し、API などは移行中の古い画面のために答え続ける。HTTPS=0 で http だけ
 *   - データは DATA_DIR（既定 /data）の notes.db と files/ だけ。バックアップはこのフォルダを丸ごと
 *   - Microsoft 365 の設定があれば、SharePoint へのコピーと Teams 議事録の取り込みを定期実行
 */
const env = process.env; // .env の「名前=」だけの行は空文字で届くので、既定の値は || で補う
const PORT = Number(env.PORT || 8080);
const DATA_DIR = env.DATA_DIR ?? "/data";
const STATIC_DIR = env.STATIC_DIR ?? join(import.meta.dirname, "..", "dist");
const PRESENCE_TTL_MS = 60_000;
const HTTPS_ON = env.HTTPS !== "0";
const HTTPS_PORT = Number(env.HTTPS_PORT || 8443);
// 利用者がつなぐ番号（docker のポート割り当てで中と外が違う時に使う）
const PUBLIC_HTTPS_PORT = Number(env.PUBLIC_HTTPS_PORT || HTTPS_PORT);

mkdirSync(DATA_DIR, { recursive: true });
const db = new Db(join(DATA_DIR, "notes.db"));

// ---------- 証明書: TLS_CERT/TLS_KEY があればそれ、無ければローカル CA で自動発行 ----------
const useOwnCert = !!(env.TLS_CERT && env.TLS_KEY);
const loadTls = (): TlsFiles => (useOwnCert ? loadCerts(env.TLS_CERT!, env.TLS_KEY!) : ensureLocalCerts(join(DATA_DIR, "tls"), defaultHosts(env.TLS_HOSTS)));
let tls = HTTPS_ON ? loadTls() : null;
if (tls) {
  console.info(`証明書: ${useOwnCert ? env.TLS_CERT : "ローカル CA（/ca.crt で配布）"}、${tls.notAfter.toISOString().slice(0, 10)} まで、名前 ${tls.hosts.join(" ")}`);
  if (!useOwnCert && !env.TLS_HOSTS) console.warn("TLS_HOSTS が空です。利用者がつなぐサーバー名・IP を .env の TLS_HOSTS に書いてください（証明書に入れる名前）");
}

// ---------- WebSocket: 「このページが変わった」と「誰が編集中か」を配る ----------
type Client = { ws: WebSocket; id: string; name: string };
const clients = new Set<Client>();
const presence = new Map<string, Map<string, number>>(); // pageId → name → at

const hub: Hub = {
  broadcast(msg, exceptId) {
    const data = JSON.stringify(msg);
    for (const c of clients) if (c.id !== exceptId && c.ws.readyState === c.ws.OPEN) c.ws.send(data);
  },
};

const keepDays = Number(env.BACKUP_KEEP_DAYS || 14);
const BACKUP_DIR = env.BACKUP_DIR ?? "/backups";
/** 利用者がこのサーバーを開く名前（TLS_HOSTS・この機械の名前・証明書にある名前） */
const hostNames = () => [...defaultHosts(env.TLS_HOSTS), ...(tls?.hosts ?? [])];
const app = createApp(db, hub, DATA_DIR, STATIC_DIR, tls ? { httpsPort: PUBLIC_HTTPS_PORT, caCert: tls.ca } : null, {
  dataDir: DATA_DIR,
  backupDir: keepDays > 0 ? BACKUP_DIR : null,
  keepDays,
  startedAt: Date.now(),
  sharepoint: !!(env.M365_TENANT_ID && env.M365_CLIENT_ID && env.M365_CLIENT_SECRET && env.SP_SITE),
}, hostNames);
const httpServer = serve(
  { fetch: (req, e) => (tls && httpsRedirect(req, PUBLIC_HTTPS_PORT)) || app.fetch(req, e), port: PORT, hostname: "0.0.0.0" },
  (i) => console.info(`軽量ノート: http://0.0.0.0:${i.port}${tls ? "（画面は https へ転送）" : ""}`),
) as Server;
const httpsServer = tls
  ? (serve(
      { fetch: app.fetch, port: HTTPS_PORT, hostname: "0.0.0.0", createServer: createHttpsServer, serverOptions: { key: tls.key, cert: tls.cert } },
      (i) => console.info(`軽量ノート: https://0.0.0.0:${i.port}`),
    ) as HttpsServer)
  : null;

// 期限の 30 日前に自動で作り直す（ローカル CA の時）。会社の証明書はファイルを差し替えれば翌日読み直す
if (httpsServer) {
  setInterval(() => {
    try {
      const next = loadTls();
      if (next.cert !== tls?.cert) {
        httpsServer.setSecureContext({ key: next.key, cert: next.cert });
        tls = next;
        console.info(`証明書を更新: ${next.notAfter.toISOString().slice(0, 10)} まで`);
      }
    } catch (e) {
      console.warn(`[tls] ${String(e).slice(0, 300)}`);
    }
  }, 24 * 3600_000).unref();
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
function onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
  const url = URL.parse(req.url ?? "/", "http://x");
  const host = req.headers.host ?? "";
  if (url?.pathname !== "/api/ws" || !allowedHost(host, hostNames()) || !ownOrigin(req.headers.origin, host, hostNames())) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const c: Client = { ws, id: url.searchParams.get("client") || randomUUID(), name: userName(url.searchParams.get("name") ?? "") };
    clients.add(c);
    ws.on("close", () => clients.delete(c));
    // 大きすぎる・壊れた合図が来ると、この後 ws が自分で切る。受けておかないとサーバーごと落ちる
    ws.on("error", (e) => console.warn(`[ws] ${String(e).slice(0, 200)}`));
    ws.on("message", (raw) => onMessage(c, String(raw)));
  });
}
httpServer.on("upgrade", onUpgrade);
httpsServer?.on("upgrade", onUpgrade);

function onMessage(c: Client, raw: string) {
  if (raw === "ping") return c.ws.send("pong");
  let m: { type?: string; pageId?: unknown; editing?: unknown };
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (m.type !== "presence" || typeof m.pageId !== "string" || m.pageId.length > 64) return;
  const now = Date.now();
  let map = presence.get(m.pageId);
  if (!map) presence.set(m.pageId, (map = new Map()));
  if (m.editing) {
    map.set(c.name, now);
    hub.broadcast({ type: "presence-ping", pageId: m.pageId, email: c.name, at: now }, c.id);
  }
  for (const [n, at] of map) if (now - at > PRESENCE_TTL_MS) map.delete(n);
  const editors = [...map].filter(([n]) => n !== c.name).map(([email, at]) => ({ email, at }));
  c.ws.send(JSON.stringify({ type: "presence", pageId: m.pageId, editors }));
}

// 切れた接続を掃除する
setInterval(() => {
  for (const c of clients) if (c.ws.readyState !== c.ws.OPEN) clients.delete(c);
}, 30_000).unref();

// ---------- 定期処理 ----------
const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
  const tick = () => fn().catch((e) => console.warn(`[${name}] ${String(e).slice(0, 500)}`));
  setTimeout(tick, 10_000).unref();
  setInterval(tick, ms).unref();
};

every(6 * 3600_000, "purge", async () => {
  const { pages, files } = db.purge();
  for (const name of files) removeFile(db, DATA_DIR, name, keepDays * 86400_000);
  if (pages) console.info(`[purge] ゴミ箱から ${pages} ページと添付 ${files.length} 件を完全に削除`);
});

// 毎晩のバックアップ（BACKUP_DIR、既定 /backups。compose では ./backups）。BACKUP_KEEP_DAYS=0 で止める
if (keepDays > 0) {
  const backup = backupJob(db, { dir: BACKUP_DIR, dataDir: DATA_DIR, keepDays, hour: Number(env.BACKUP_HOUR || 3), settings: settingsText(env), certs: useOwnCert ? [env.TLS_CERT!, env.TLS_KEY!] : [] });
  every(10 * 60_000, "backup", async () => {
    if (backup.due()) backup.run();
  });
  console.info(`バックアップ: 毎日 ${env.BACKUP_HOUR || 3} 時以降に ${BACKUP_DIR} へ（${keepDays}日分）`);
}

if (env.NOTE_EXPORT_DIR) {
  const copy = folderCopy(db, env.NOTE_EXPORT_DIR, DATA_DIR);
  every(5 * 60_000, "folder-copy", copy.run);
  console.info(`ノートと添付の書き出し: ${env.NOTE_EXPORT_DIR}（5分おき）`);
}

const m365 = env.M365_TENANT_ID && env.M365_CLIENT_ID && env.M365_CLIENT_SECRET
  ? graphClient({ tenantId: env.M365_TENANT_ID, clientId: env.M365_CLIENT_ID, clientSecret: env.M365_CLIENT_SECRET })
  : null;

if (m365 && env.SP_SITE) {
  const copy = sharepointCopy(db, m365, { site: env.SP_SITE, library: env.SP_LIBRARY || "軽量ノート" }, DATA_DIR);
  every(Number(env.SP_COPY_MINUTES || 5) * 60_000, "sharepoint", copy.run);
  console.info(`SharePoint へのコピー: ${env.SP_SITE} / ${env.SP_LIBRARY || "軽量ノート"}（${env.SP_COPY_MINUTES || 5}分おき）`);
}

if (m365 && env.MEETING_USERS) {
  const users = env.MEETING_USERS.split(",").map((s) => s.trim()).filter(Boolean);
  const imp = meetingImporter(db, m365, { users, folder: env.MEETING_FOLDER || "議事録" }, (pageId) => hub.broadcast({ type: "changed", pageId }));
  every(Number(env.MEETING_POLL_MINUTES || 15) * 60_000, "meetings", imp.run);
  console.info(`Teams 議事録の取り込み: ${users.length} 人（${env.MEETING_POLL_MINUTES || 15}分おき）`);
}

const stop = () => {
  httpServer.close();
  httpsServer?.close();
  db.sql.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
