/**
 * デモ版専用: 社内サーバーをブラウザ内で再現する。
 * 本番と同じ Remote の約束（版の番号での競合検知・版履歴・ゴミ箱・変更の合図）で動く。
 * データはこの端末の localStorage にだけ残る。
 */
import { ancestors } from "../../shared/frontmatter";
import type { Member, Page, ReadAsk, TrashItem, VersionMeta } from "../../shared/types";
import type { LiveHandlers, Remote, SaveResult } from "../store/remote/types";
import { SAMPLE_PAGES } from "./samples";

const YOU: Member = { id: "you", email: "you@example.com", name: "you", department: "開発部", title: "", rank: "", extension: "", about: "", avatar: "" };
const COLLEAGUE = "sato";
const KEY = "light-notes-demo-v4";

type File = { page: Page; trashed: number | null; versions: { id: string; title: string; body: string; author: string; at: number }[] };
type Db = { files: Record<string, File>; n: number; reads?: ReadAsk[]; me?: Member; workspaces?: string[]; workspaceOrder?: [string, number][]; notebooks?: string[] };

function seed(): Db {
  const now = Date.now();
  const files: Record<string, File> = {};
  SAMPLE_PAGES.forEach((p, i) => {
    files[p.id] = {
      page: { id: p.id, title: p.title, body: p.body, folder: p.folder, pinned: !!p.pinned, etag: `"e${i}-1"`, updatedBy: p.by, createdAt: now - (i + 2) * 86400_000, updatedAt: now - i * 3600_000 * 5 },
      trashed: null,
      versions: [],
    };
  });
  return { files, n: 100 };
}

let db: Db = (() => {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Db;
  } catch {
    /* 使えない環境ではメモリだけ */
  }
  return seed();
})();
const persist = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* noop */
  }
};

/** 残しておくワークスペース。覚え始める前のデータでは、ページのある所から作る */
const kept = () => (db.workspaces ??= [...new Set(Object.values(db.files).flatMap((f) => (f.trashed ? [] : ancestors(f.page.folder))))]);

const me = () => db.me ?? YOU;

const dataUrl = (b: Blob) =>
  new Promise<string>((ok, ng) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => ng(r.error);
    r.readAsDataURL(b);
  });

export function resetDemo() {
  try {
    localStorage.removeItem(KEY);
    indexedDB.deleteDatabase("light-notes-v3");
  } catch {
    /* noop */
  }
}

// 前回の取り込みより後に変わったページと、消えたページの ID
let pulledOnce = false;
const dirty = new Set<string>();
const gone = new Set<string>();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function write(p: Page, author: string, baseEtag: string | null): SaveResult {
  const now = Date.now();
  const f = db.files[p.id];
  // 消えたページは、版なしで送り直された時だけ元に戻す（サーバーと同じ）
  if ((!f || f.trashed) && baseEtag !== null) return { ok: false, current: null };
  if (f && !f.trashed && f.page.etag !== baseEtag) return { ok: false, current: f.page };
  // 保存のたびに前の版が履歴に残る
  const versions = f ? [{ id: `v${++db.n}`, title: f.page.title, body: f.page.body, author: f.page.updatedBy, at: f.page.updatedAt }, ...f.versions] : [];
  const etag = `"e${++db.n}"`;
  // 並べ替えただけなら、書いた人と更新日時は変えない（サーバーと同じ）
  const old = f && !f.trashed ? f.page : null;
  const onlyOrder = old && old.title === p.title && old.body === p.body && old.folder === p.folder && (old.position ?? null) !== (p.position ?? null);
  db.files[p.id] = { page: { ...p, etag, updatedBy: onlyOrder ? old.updatedBy : author, updatedAt: onlyOrder ? old.updatedAt : now }, trashed: null, versions };
  persist();
  return { ok: true, etag, updatedAt: now };
}

let handlers: LiveHandlers | null = null;
const editingNow = new Map<string, number>();

/** 佐藤さんが今のページの末尾に1行足す。「変わった」の合図で即座に届く */
export function colleagueEdits(pageId: string, line: string) {
  if (!db.files[pageId] || db.files[pageId].trashed) return;
  const at = Date.now();
  editingNow.set(pageId, at);
  handlers?.onPresencePing(pageId, COLLEAGUE, at);
  setTimeout(() => {
    const cur = db.files[pageId]?.page;
    if (!cur) return;
    write({ ...cur, body: cur.body.replace(/\n*$/, "") + "\n" + line + "\n" }, COLLEAGUE, cur.etag);
    dirty.add(pageId);
    handlers?.onChanged();
  }, 700);
}

export const mockRemote: Remote = {
  async init() {
    return me();
  },
  async saveProfile(p) {
    db.me = { ...me(), ...p, avatar: me().avatar };
    persist();
    return db.me;
  },
  async saveAvatar(image) {
    const avatar = image ? await dataUrl(image) : "";
    db.me = { ...me(), avatar };
    persist();
    return db.me;
  },
  async members() {
    return [me(), { id: "sato", email: "sato@example.com", name: COLLEAGUE, department: "営業部", title: "課長", rank: "", extension: "1234", about: "お客さまとの窓口です", avatar: "" }];
  },
  async pull() {
    await wait(40);
    let items: File[];
    if (!pulledOnce) {
      pulledOnce = true;
      items = Object.values(db.files).filter((f) => !f.trashed);
    } else items = [...dirty].map((id) => db.files[id]).filter((f) => f !== undefined).filter((f) => !f.trashed);
    const removed = [...gone];
    dirty.clear();
    gone.clear();
    return { changed: items.map((f) => f.page), removed, workspaces: kept(), workspaceOrder: db.workspaceOrder ?? [], notebooks: db.notebooks ?? [] };
  },
  async changeWorkspaces(add, remove, order, notebooks) {
    db.workspaces = [...new Set([...kept().filter((ws) => !remove.includes(ws)), ...add])];
    const now = db.workspaces;
    const all = new Map<string, number | null>([...(db.workspaceOrder ?? []).filter(([ws]) => !remove.includes(ws)), ...order]);
    db.workspaceOrder = [...all].flatMap(([ws, at]): [string, number][] => (at !== null && now.includes(ws) ? [[ws, at]] : []));
    const marks = new Map([...(db.notebooks ?? []).filter((ws) => !remove.includes(ws)).map((ws): [string, boolean] => [ws, true]), ...notebooks]);
    db.notebooks = [...marks].flatMap(([ws, on]) => (on && now.includes(ws) ? [ws] : []));
    persist();
  },
  async save(p, baseEtag) {
    await wait(120);
    return write(p, me().name, baseEtag);
  },
  async trash(p) {
    const f = db.files[p.id];
    if (f) {
      f.trashed = Date.now();
      persist();
    }
  },
  async restore(id) {
    const f = db.files[id];
    if (!f) return null;
    f.trashed = null;
    persist();
    return f.page;
  },
  async listTrash(): Promise<TrashItem[]> {
    return Object.entries(db.files).flatMap(([id, f]) => (f.trashed ? [{ id, title: f.page.title, deletedAt: f.trashed, deletedBy: me().name }] : []));
  },
  async purge(id) {
    delete db.files[id];
    persist();
  },
  async reads() {
    return db.reads ?? [];
  },
  async askRead(pageId, names) {
    db.reads = (db.reads ?? []).filter((r) => r.pageId !== pageId);
    if (names) db.reads.unshift({ pageId, by: me().name, at: Date.now(), names, reads: [] });
    persist();
    handlers?.onReads();
  },
  async markRead(pageId, on) {
    const ask = db.reads?.find((r) => r.pageId === pageId);
    if (!ask) return;
    ask.reads = ask.reads.filter((r) => r.name !== me().name);
    if (on) ask.reads.push({ name: me().name, at: Date.now() });
    persist();
    handlers?.onReads();
  },
  async versions(p): Promise<VersionMeta[]> {
    const f = db.files[p.id];
    const out: VersionMeta[] = [];
    for (const v of f?.versions ?? []) {
      const prev = out[out.length - 1];
      if (!prev || prev.author !== v.author || prev.createdAt - v.at >= 10 * 60_000) out.push({ id: v.id, author: v.author, createdAt: v.at });
    }
    return out;
  },
  async versionContent(p, vid) {
    const v = db.files[p.id]?.versions.find((x) => x.id === vid);
    return { title: v?.title ?? p.title, body: v?.body ?? "" };
  },
  async upload(file) {
    // デモでは添付を data: URL のまま本文に入れる
    const url = await new Promise<string>((r) => {
      const fr = new FileReader();
      fr.onload = () => r(String(fr.result));
      fr.readAsDataURL(file);
    });
    return { url };
  },
  live: {
    connect(h) {
      handlers = h;
    },
    presence(pageId) {
      const at = editingNow.get(pageId);
      handlers?.onPresence(pageId, at && Date.now() - at < 60_000 ? [{ name: COLLEAGUE, at }] : []);
    },
  },
};
