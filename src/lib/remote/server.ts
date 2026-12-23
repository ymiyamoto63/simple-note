import type { Page, TrashItem, VersionMeta } from "../../../shared/types";
import { NAME_PARAM } from "../https";
import * as idb from "../idb";
import { ServerError, type RelayHandlers, type Remote, type SaveResult } from "./types";

/**
 * 保存先: 社内サーバー（同じオリジンの /api）。ログインは無く、各自が最初に入れた名前で編集者を表示する。
 * 変更の合図は WebSocket で届き、合図が来たら差分（since=seq）だけを取りに行く。
 */
const NAME_KEY = "light-notes-name";
const CLIENT_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);

let name = "";
let seq = 0;
const SEQ_KEY = "srv:seq"; // ページと同じ IndexedDB に置く（片方だけ消えて取りこぼすのを防ぐ）

const headers = (extra: Record<string, string> = {}) => ({ "x-user": encodeURIComponent(name), "x-client": CLIENT_ID, ...extra });

/** 返事が来ないまま送信が止まり続けないように、保存と削除は待つ時間を区切る */
const SEND_TIMEOUT = 30_000;

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(path, { ...init, headers: headers(init.headers as Record<string, string>) });
  if (!res.ok && res.status !== 409 && res.status !== 404) throw new ServerError(res.status);
  return res;
}

export const serverRemote: Remote = {
  async init() {
    // http の画面から https へ移ってきた時は、名前を URL で受け取る
    const u = new URL(location.href);
    const carried = u.searchParams.get(NAME_PARAM);
    if (carried !== null) {
      u.searchParams.delete(NAME_PARAM);
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    }
    try {
      if (carried && !localStorage.getItem(NAME_KEY)) localStorage.setItem(NAME_KEY, carried.trim().slice(0, 40));
      name = localStorage.getItem(NAME_KEY) ?? "";
    } catch {
      /* 保存できない環境では毎回たずねる */
    }
    seq = Number((await idb.kvGet<number>(SEQ_KEY)) ?? 0) || 0;
    return name || null;
  },
  async login(n?: string) {
    const v = (n ?? "").trim().slice(0, 40);
    if (!v) return;
    try {
      localStorage.setItem(NAME_KEY, v);
    } catch {
      /* noop */
    }
    location.reload();
  },
  async pull() {
    const res = await api(`/api/pages?since=${seq}`);
    const j = (await res.json()) as { pages: Page[]; removed: string[]; seq: number };
    // サーバーを作り直した（seq が戻った）ら全件を取り直す
    if (j.seq < seq) {
      seq = 0;
      return serverRemote.pull();
    }
    seq = j.seq;
    idb.kvSet(SEQ_KEY, seq);
    return { changed: j.pages, removed: j.removed };
  },
  async save(p, baseEtag): Promise<SaveResult> {
    const res = await api(`/api/pages/${p.id}`, {
      method: "PUT",
      signal: AbortSignal.timeout(SEND_TIMEOUT),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: p.title, body: p.body, folder: p.folder, pinned: p.pinned, createdAt: p.createdAt, baseEtag }),
    });
    const j = await res.json();
    if (res.status === 409) return { ok: false, current: j.current as Page | null };
    return { ok: true, etag: j.etag, itemId: j.itemId, updatedAt: j.updatedAt };
  },
  async trash(p) {
    await api(`/api/pages/${p.id}`, { method: "DELETE", signal: AbortSignal.timeout(SEND_TIMEOUT) });
  },
  async restore(id) {
    const res = await api(`/api/trash/${id}/restore`, { method: "POST" });
    return res.ok ? ((await res.json()) as Page) : null;
  },
  async listTrash(): Promise<TrashItem[]> {
    return (await api("/api/trash")).json();
  },
  async versions(p): Promise<VersionMeta[]> {
    return (await api(`/api/pages/${p.id}/versions`)).json();
  },
  async versionContent(p, vid) {
    const res = await api(`/api/pages/${p.id}/versions/${vid}`);
    return res.ok ? res.json() : { title: p.title, body: "" };
  },
  async upload(file, fileName) {
    const res = await api("/api/files", { method: "POST", headers: { "x-filename": encodeURIComponent(fileName) }, body: file });
    return res.json();
  },
  async fileUrl(rel) {
    return rel;
  },
  relay: (() => {
    let ws: WebSocket | null = null;
    let h: RelayHandlers | null = null;
    let retry = 500;
    let last: string | null = null; // 接続前に頼まれた「編集中」の合図は、つながった時に送る
    const open = () => {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${location.host}/api/ws?client=${CLIENT_ID}&name=${encodeURIComponent(name)}`);
      ws.onopen = () => {
        retry = 500;
        if (last) ws?.send(last);
        h?.onChanged(); // 切れていた間の変更を取りに行く
      };
      ws.onmessage = (e) => {
        if (e.data === "pong") return;
        const m = JSON.parse(String(e.data));
        if (m.type === "changed") h?.onChanged();
        else if (m.type === "presence") h?.onPresence(m.pageId, m.editors);
        else if (m.type === "presence-ping") h?.onPresencePing(m.pageId, m.email, m.at);
      };
      ws.onclose = () => {
        ws = null;
        setTimeout(open, (retry = Math.min(retry * 2, 15_000)));
      };
    };
    setInterval(() => ws?.readyState === 1 && ws.send("ping"), 25_000);
    return {
      connect(handlers: RelayHandlers) {
        h = handlers;
        if (!ws) open();
      },
      changed() {
        /* サーバーが保存のたびに自分で配る */
      },
      presence(pageId: string, editing: boolean) {
        last = JSON.stringify({ type: "presence", pageId, editing });
        if (ws?.readyState === 1) ws.send(last);
      },
    };
  })(),
};
