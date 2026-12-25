import type { Member, Page, PageFile, ReadAsk, ServerStatus, TrashItem, VersionMeta } from "../../../shared/types";
import * as idb from "../../kit/idb";
import { noteVersion } from "../../kit/version";
import { ServerError, type PullResult, type LiveHandlers, type Remote, type SaveResult } from "./types";

/**
 * 保存先: 社内サーバー（同じオリジンの /api）。だれが書いたかは、ログインのクッキーからサーバーが決める。
 * 変更の合図は WebSocket で届き、合図が来たら差分（since=seq）だけを取りに行く。
 */
const CLIENT_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);

let signedOut = () => {};
let seq = 0;
const SEQ_KEY = "srv:seq"; // ページと同じ IndexedDB に置く（片方だけ消えて取りこぼすのを防ぐ）

const EPOCH_KEY = "srv:epoch";
let epoch: string | null = null;

const headers = (extra: Record<string, string> = {}) => ({ "x-client": CLIENT_ID, ...extra });

/** 返事が来ないまま送信が止まり続けないように、保存と削除は待つ時間を区切る */
const SEND_TIMEOUT = 30_000;
/** 取り込みは初回の全件もあるので長めに待つ。区切らないと、返事が来ない1回のせいで以後ずっと同期が止まる */
const PULL_TIMEOUT = 120_000;
/** 起動の時にだれかを確かめる。返事が無ければ、前にログインした人のまま手元のページで始める */
const ME_TIMEOUT = 10_000;

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(path, { ...init, headers: headers(init.headers as Record<string, string>) });
  if (res.status === 401) signedOut();
  if (!res.ok && res.status !== 409 && res.status !== 404) throw new ServerError(res.status);
  return res;
}

async function changes(since: number) {
  const res = await api(`/api/pages?since=${since}`, { signal: AbortSignal.timeout(PULL_TIMEOUT) });
  noteVersion(res.headers.get("x-app-version"));
  return (await res.json()) as { pages: Page[]; removed: string[]; workspaces?: string[]; workspaceOrder?: [string, number][]; notebooks?: string[]; seq: number; epoch?: { id: string; at: number } };
}

/** ログイン・プロファイルの API。断られた時は、サーバーが返した文をそのまま画面に出す */
async function account(method: string, path: string, body?: unknown): Promise<Response> {
  const raw = body instanceof Blob;
  const res = await fetch(path, { method, signal: AbortSignal.timeout(SEND_TIMEOUT), headers: headers(raw ? {} : { "content-type": "application/json" }), body: raw ? body : body === undefined ? undefined : JSON.stringify(body) });
  if (res.ok) return res;
  if (res.status === 401) signedOut();
  const reason = ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error;
  throw res.status < 500 && res.status !== 401 && typeof reason === "string" ? new Error(reason) : new ServerError(res.status);
}
const member = async (res: Promise<Response>) => (await (await res).json()) as Member;

export const serverRemote: Remote = {
  async init(onSignedOut) {
    signedOut = onSignedOut;
    seq = Number((await idb.kvGet<number>(SEQ_KEY)) ?? 0) || 0;
    epoch = (await idb.kvGet<string>(EPOCH_KEY)) ?? null;
    const res = await fetch("/api/me", { signal: AbortSignal.timeout(ME_TIMEOUT) });
    if (res.status === 401) return null;
    if (!res.ok) throw new ServerError(res.status);
    return (await res.json()) as Member;
  },
  signIn: (email, password) => member(account("POST", "/api/session", { email, password })),
  register: (a) => member(account("POST", "/api/accounts", a)),
  async signOut() {
    await account("DELETE", "/api/session");
  },
  async changePassword(current, next) {
    await account("PUT", "/api/me/password", { current, next });
  },
  saveProfile: (p) => member(account("PUT", "/api/me", p)),
  saveAvatar: (image) => member(image ? account("PUT", "/api/me/avatar", image) : account("DELETE", "/api/me/avatar")),
  members: async () => (await (await api("/api/members")).json()) as Member[],
  async pull() {
    let j = await changes(seq);
    let reset: PullResult["reset"];
    // バックアップから戻した（epoch が変わった）か、作り直した（seq が戻った）なら、全件を取り直す
    if ((epoch && j.epoch && j.epoch.id !== epoch) || j.seq < seq) {
      reset = { at: epoch && j.epoch && j.epoch.id !== epoch ? j.epoch.at : null };
      j = await changes(0);
    }
    seq = j.seq;
    epoch = j.epoch?.id ?? null;
    idb.kvSet(SEQ_KEY, seq);
    idb.kvSet(EPOCH_KEY, epoch);
    return { changed: j.pages, removed: j.removed, workspaces: j.workspaces, workspaceOrder: j.workspaceOrder, notebooks: j.notebooks, reset };
  },
  async save(p, baseEtag, keep): Promise<SaveResult> {
    const res = await api(`/api/pages/${p.id}`, {
      method: "PUT",
      signal: AbortSignal.timeout(SEND_TIMEOUT),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: p.title, body: p.body, folder: p.folder, position: p.position, pinned: p.pinned, createdAt: p.createdAt, baseEtag, keep }),
    });
    if (res.status === 409) return { ok: false, current: ((await res.json()) as { current: Page | null }).current };
    const j = (await res.json()) as { etag: string; updatedAt: number };
    return { ok: true, etag: j.etag, updatedAt: j.updatedAt };
  },
  async trash(p) {
    await api(`/api/pages/${p.id}`, { method: "DELETE", signal: AbortSignal.timeout(SEND_TIMEOUT) });
  },
  async changeWorkspaces(add, remove, order, notebooks) {
    await api("/api/workspaces", { method: "POST", signal: AbortSignal.timeout(SEND_TIMEOUT), headers: { "content-type": "application/json" }, body: JSON.stringify({ add, remove, order, notebooks }) });
  },
  async restore(id) {
    const res = await api(`/api/trash/${id}/restore`, { method: "POST" });
    return res.ok ? ((await res.json()) as Page) : null;
  },
  async listTrash(): Promise<TrashItem[]> {
    return (await api("/api/trash")).json();
  },
  async purge(id) {
    const res = await api(`/api/trash/${id}`, { method: "DELETE" });
    if (!res.ok) throw new ServerError(res.status);
  },
  async files(p): Promise<PageFile[]> {
    return (await api(`/api/pages/${p.id}/files`)).json();
  },
  async removeFile(name) {
    const res = await api(`/api/files/${name}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new ServerError(res.status); // 404 はほかの人が先に消した
  },
  async names() {
    const res = await api("/api/names");
    return res.ok ? ((await res.json()) as string[]) : [];
  },
  async status() {
    const res = await api("/api/status");
    return res.ok ? ((await res.json()) as ServerStatus) : null;
  },
  async sendError(e) {
    await api("/api/errors", { method: "POST", signal: AbortSignal.timeout(SEND_TIMEOUT), headers: { "content-type": "application/json" }, body: JSON.stringify(e) });
  },
  async keepVersion(p) {
    await api(`/api/pages/${p.id}/versions`, { method: "POST", signal: AbortSignal.timeout(SEND_TIMEOUT), headers: { "content-type": "application/json" }, body: JSON.stringify({ title: p.title, body: p.body }) });
  },
  async reads(): Promise<ReadAsk[]> {
    const res = await api("/api/reads");
    return res.ok ? res.json() : [];
  },
  async askRead(id, names) {
    const res = await api(`/api/reads/${id}`, names ? { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ names }) } : { method: "DELETE" });
    if (!res.ok) throw new ServerError(res.status);
  },
  async markRead(id, on) {
    const res = await api(`/api/reads/${id}/mark`, { method: on ? "PUT" : "DELETE" });
    if (!res.ok) throw new ServerError(res.status);
  },
  async versions(p): Promise<VersionMeta[]> {
    return (await api(`/api/pages/${p.id}/versions`)).json();
  },
  async versionContent(p, vid) {
    const res = await api(`/api/pages/${p.id}/versions/${vid}`);
    if (!res.ok) throw new ServerError(res.status); // 空の本文を返すと「この版に戻す」で白紙になる
    return res.json();
  },
  async upload(file, fileName) {
    const res = await api("/api/files", { method: "POST", headers: { "x-filename": encodeURIComponent(fileName) }, body: file });
    return res.json();
  },
  live: (() => {
    let ws: WebSocket | null = null;
    let h: LiveHandlers | null = null;
    let retry = 500;
    let last: string | null = null; // 接続前に頼まれた「編集中」の合図は、つながった時に送る
    const open = () => {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${location.host}/api/ws?client=${CLIENT_ID}`);
      ws.onopen = () => {
        retry = 500;
        if (last) ws?.send(last);
        h?.onReads();
        h?.onChanged(); // 切れていた間の変更を取りに行く
      };
      ws.onmessage = (e) => {
        if (e.data === "pong") return;
        const m = JSON.parse(String(e.data));
        if (m.type === "changed") h?.onChanged();
        else if (m.type === "reads") h?.onReads();
        else if (m.type === "presence") h?.onPresence(m.pageId, m.editors);
        else if (m.type === "presence-ping") h?.onPresencePing(m.pageId, m.name, m.at);
      };
      ws.onclose = () => {
        ws = null;
        setTimeout(open, (retry = Math.min(retry * 2, 15_000)));
      };
    };
    setInterval(() => ws?.readyState === 1 && ws.send("ping"), 25_000);
    return {
      connect(handlers: LiveHandlers) {
        h = handlers;
        if (!ws) open();
      },
      presence(pageId: string, editing: boolean) {
        last = JSON.stringify({ type: "presence", pageId, editing });
        if (ws?.readyState === 1) ws.send(last);
      },
    };
  })(),
};
