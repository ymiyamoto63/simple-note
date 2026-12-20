import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { WebSocketServer, type WebSocket } from "ws";
import { createApp, who, type Hub } from "./app.ts";
import { backupJob } from "./backup.ts";
import { Db } from "./db.ts";
import { graphClient } from "./graph.ts";
import { meetingImporter } from "./meetings.ts";
import { sharepointCopy } from "./sharepoint.ts";

/**
 * 社内サーバー1台で動く本体。docker compose up で起動する。
 *   - 画面（dist/）と API と WebSocket を同じポートで配る
 *   - データは DATA_DIR（既定 /data）の notes.db と files/ だけ。バックアップはこのフォルダを丸ごと
 *   - Microsoft 365 の設定があれば、SharePoint へのコピーと Teams 議事録の取り込みを定期実行
 */
const env = process.env;
const PORT = Number(env.PORT ?? 8080);
const DATA_DIR = env.DATA_DIR ?? "/data";
const STATIC_DIR = env.STATIC_DIR ?? join(import.meta.dirname, "..", "dist");
const PRESENCE_TTL_MS = 60_000;

mkdirSync(DATA_DIR, { recursive: true });
const db = new Db(join(DATA_DIR, "notes.db"));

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

const app = createApp(db, hub, DATA_DIR, STATIC_DIR);
const server = serve({ fetch: app.fetch, port: PORT, hostname: "0.0.0.0" }, (i) => console.info(`軽量ノート: http://0.0.0.0:${i.port}`));

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname !== "/api/ws") return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const c: Client = { ws, id: url.searchParams.get("client") || randomUUID(), name: who(url.searchParams.get("name") ?? "") };
    clients.add(c);
    ws.on("close", () => clients.delete(c));
    ws.on("message", (raw) => onMessage(c, String(raw)));
  });
});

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
  const n = db.purge();
  if (n) console.info(`[purge] ゴミ箱から ${n} ページを完全に削除`);
});

// 毎晩のバックアップ（BACKUP_DIR、既定 /backups。compose では ./backups）。BACKUP_KEEP_DAYS=0 で止める
const keepDays = Number(env.BACKUP_KEEP_DAYS ?? 14);
if (keepDays > 0) {
  const backup = backupJob(db, { dir: env.BACKUP_DIR ?? "/backups", dataDir: DATA_DIR, keepDays, hour: Number(env.BACKUP_HOUR ?? 3) });
  every(10 * 60_000, "backup", async () => {
    if (backup.due()) backup.run();
  });
  console.info(`バックアップ: 毎日 ${env.BACKUP_HOUR ?? 3} 時以降に ${env.BACKUP_DIR ?? "/backups"} へ（${keepDays}日分）`);
}

const m365 = env.M365_TENANT_ID && env.M365_CLIENT_ID && env.M365_CLIENT_SECRET
  ? graphClient({ tenantId: env.M365_TENANT_ID, clientId: env.M365_CLIENT_ID, clientSecret: env.M365_CLIENT_SECRET })
  : null;

if (m365 && env.SP_SITE) {
  const copy = sharepointCopy(db, m365, { site: env.SP_SITE, library: env.SP_LIBRARY || "軽量ノート" }, DATA_DIR);
  every(Number(env.SP_COPY_MINUTES ?? 5) * 60_000, "sharepoint", copy.run);
  console.info(`SharePoint へのコピー: ${env.SP_SITE} / ${env.SP_LIBRARY || "軽量ノート"}（${env.SP_COPY_MINUTES ?? 5}分おき）`);
}

if (m365 && env.MEETING_USERS) {
  const users = env.MEETING_USERS.split(",").map((s) => s.trim()).filter(Boolean);
  const imp = meetingImporter(db, m365, { users, folder: env.MEETING_FOLDER || "議事録" }, (pageId) => hub.broadcast({ type: "changed", pageId }));
  every(Number(env.MEETING_POLL_MINUTES ?? 15) * 60_000, "meetings", imp.run);
  console.info(`Teams 議事録の取り込み: ${users.length} 人（${env.MEETING_POLL_MINUTES ?? 15}分おき）`);
}

const stop = () => {
  server.close();
  db.sql.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
