import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { allowedHost, ownOrigin } from "./http/hosts.ts";
import { jsonFields } from "./http/json.ts";
import { userName } from "./http/user.ts";
import { oldEditor } from "./http/oldScreens.ts";

/** 変更の合図を配る先（WebSocket の集まり）。テストでは空の実装を渡す */
export type Hub = { broadcast(msg: unknown, exceptId?: string): void };

const PRESENCE_TTL_MS = 60_000;
type Client = { ws: WebSocket; id: string; name: string };

/** WebSocket で「このページが変わった」と「誰が編集中か」を配る。hosts はこのサーバーを開ける名前 */
export function liveHub(hosts: () => string[]) {
  const clients = new Set<Client>();
  const presence = new Map<string, Map<string, number>>(); // pageId → name → at

  const hub: Hub = {
    broadcast(msg, exceptId) {
      const data = JSON.stringify(msg);
      for (const c of clients) if (c.id !== exceptId && c.ws.readyState === c.ws.OPEN) c.ws.send(data);
    },
  };

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  function onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = URL.parse(req.url ?? "/", "http://x");
    const host = req.headers.host ?? "";
    if (url?.pathname !== "/api/ws" || !allowedHost(host, hosts()) || !ownOrigin(req.headers.origin, host, hosts())) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c: Client = { ws, id: url.searchParams.get("client") || randomUUID(), name: userName(url.searchParams.get("name") ?? "") };
      clients.add(c);
      ws.on("close", () => clients.delete(c));
      // 大きすぎる・壊れた合図が来ると、この後 ws が自分で切る。受けておかないとサーバーごと落ちる
      ws.on("error", (e) => console.warn(`[ws] ${String(e).slice(0, 200)}`));
      ws.on("message", (raw) => onMessage(c, String(raw)));
    });
  }
  function onMessage(c: Client, raw: string) {
    if (raw === "ping") return c.ws.send("pong");
    const m = jsonFields(raw);
    if (m.type !== "presence" || typeof m.pageId !== "string" || m.pageId.length > 64) return;
    const now = Date.now();
    let map = presence.get(m.pageId);
    if (!map) presence.set(m.pageId, (map = new Map()));
    if (m.editing) {
      map.set(c.name, now);
      hub.broadcast({ type: "presence-ping", pageId: m.pageId, ...oldEditor({ name: c.name, at: now }) }, c.id);
    }
    for (const [n, at] of map) if (now - at > PRESENCE_TTL_MS) map.delete(n);
    const editors = [...map].filter(([n]) => n !== c.name).map(([name, at]) => oldEditor({ name, at }));
    c.ws.send(JSON.stringify({ type: "presence", pageId: m.pageId, editors }));
  }

  // 切れた接続を掃除する
  setInterval(() => {
    for (const c of clients) if (c.ws.readyState !== c.ws.OPEN) clients.delete(c);
  }, 30_000).unref();

  return { hub, onUpgrade };
}
