/**
 * デモ版専用: 社内サーバーをブラウザ内で再現する。
 * 本番と同じ Remote の約束（eTag での競合検知・版履歴・ゴミ箱・変更の合図）で動く。
 * データはこの端末の localStorage にだけ残る。
 */
import type { Page, ReadAsk, TrashItem, VersionMeta } from "../../shared/types";
import type { RelayHandlers, Remote, SaveResult } from "../store/remote/types";
import { SAMPLE_PAGES } from "./samples";

export const ME = "you@example.com";
const COLLEAGUE = "sato@example.com";
const KEY = "light-notes-demo-v3";

type File = { page: Page; trashed: number | null; versions: { id: string; title: string; body: string; author: string; at: number }[] };
type Db = { files: Record<string, File>; n: number; reads?: ReadAsk[] };

function seed(): Db {
  const now = Date.now();
  const files: Record<string, File> = {};
  SAMPLE_PAGES.forEach((p, i) => {
    const itemId = `item-${i + 1}`;
    files[itemId] = {
      page: { id: p.id, title: p.title, body: p.body, folder: p.folder, pinned: !!p.pinned, etag: `"e${i}-1"`, itemId, updatedBy: p.by, createdAt: now - (i + 2) * 86400_000, updatedAt: now - i * 3600_000 * 5 },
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

export function resetDemo() {
  try {
    localStorage.removeItem(KEY);
    indexedDB.deleteDatabase("light-notes-v3");
  } catch {
    /* noop */
  }
}

// 「前回の pull 以降に変わったファイル」を覚える（delta の代わり）
let pulledOnce = false;
const dirty = new Set<string>();
const gone = new Set<string>();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function write(itemId: string | null, p: Page, author: string, baseEtag: string | null): SaveResult {
  const now = Date.now();
  if (!itemId) {
    itemId = `item-${++db.n}`;
    const etag = `"e${db.n}-1"`;
    const page = { ...p, itemId, etag, updatedBy: author, updatedAt: now };
    db.files[itemId] = { page, trashed: null, versions: [] };
    persist();
    return { ok: true, etag, itemId, updatedAt: now };
  }
  const f = db.files[itemId];
  if (!f || f.trashed) return { ok: false, current: null };
  if (baseEtag && f.page.etag !== baseEtag) return { ok: false, current: f.page };
  // 保存のたびに前の版が履歴に残る
  f.versions.unshift({ id: `v${++db.n}`, title: f.page.title, body: f.page.body, author: f.page.updatedBy, at: f.page.updatedAt });
  const etag = `"e${++db.n}"`;
  f.page = { ...p, itemId, etag, updatedBy: author, updatedAt: now };
  persist();
  return { ok: true, etag, itemId, updatedAt: now };
}

let handlers: RelayHandlers | null = null;
const editingNow = new Map<string, number>();

/** 佐藤さんが今のページの末尾に1行足す。中継の「変わった」合図で即座に届く */
export function colleagueEdits(pageId: string, line: string) {
  const f = Object.values(db.files).find((x) => x.page.id === pageId && !x.trashed);
  if (!f) return false;
  const at = Date.now();
  editingNow.set(pageId, at);
  handlers?.onPresencePing(pageId, COLLEAGUE, at);
  setTimeout(() => {
    const cur = f.page;
    write(cur.itemId, { ...cur, body: cur.body.replace(/\n*$/, "") + "\n" + line + "\n" }, COLLEAGUE, cur.etag);
    if (cur.itemId) dirty.add(cur.itemId);
    handlers?.onChanged();
  }, 700);
  return true;
}

export const mockRemote: Remote = {
  async init() {
    return ME;
  },
  async login() {},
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
    return { changed: items.map((f) => f.page), removed };
  },
  async save(p, baseEtag) {
    await wait(120);
    return write(p.itemId, p, ME, baseEtag);
  },
  async trash(p) {
    const f = p.itemId && db.files[p.itemId];
    if (f) {
      f.trashed = Date.now();
      persist();
    }
  },
  async restore(itemId) {
    const f = db.files[itemId];
    if (!f) return null;
    f.trashed = null;
    persist();
    return f.page;
  },
  async listTrash(): Promise<TrashItem[]> {
    return Object.entries(db.files).flatMap(([itemId, f]) => (f.trashed ? [{ itemId, title: f.page.title, deletedAt: f.trashed, deletedBy: ME }] : []));
  },
  async purge(itemId) {
    delete db.files[itemId];
    persist();
  },
  async reads() {
    return db.reads ?? [];
  },
  async askRead(pageId, names) {
    db.reads = (db.reads ?? []).filter((r) => r.pageId !== pageId);
    if (names) db.reads.unshift({ pageId, by: ME, at: Date.now(), names, reads: [] });
    persist();
    handlers?.onReads();
  },
  async markRead(pageId, on) {
    const ask = db.reads?.find((r) => r.pageId === pageId);
    if (!ask) return;
    ask.reads = ask.reads.filter((r) => r.name !== ME);
    if (on) ask.reads.push({ name: ME, at: Date.now() });
    persist();
    handlers?.onReads();
  },
  async versions(p): Promise<VersionMeta[]> {
    const f = p.itemId ? db.files[p.itemId] : null;
    const out: VersionMeta[] = [];
    for (const v of f?.versions ?? []) {
      const prev = out[out.length - 1];
      if (prev && prev.author === v.author && prev.createdAt - v.at < 10 * 60_000) prev.count++;
      else out.push({ id: v.id, author: v.author, createdAt: v.at, count: 1 });
    }
    return out;
  },
  async versionContent(p, vid) {
    const v = db.files[p.itemId ?? ""]?.versions.find((x) => x.id === vid);
    return { title: v?.title ?? p.title, body: v?.body ?? "" };
  },
  async upload(file, name) {
    // デモでは添付を data: URL のまま本文に入れる
    void name;
    const url = await new Promise<string>((r) => {
      const fr = new FileReader();
      fr.onload = () => r(String(fr.result));
      fr.readAsDataURL(file);
    });
    return { url };
  },
  async fileUrl(rel) {
    return rel;
  },
  relay: {
    connect(h) {
      handlers = h;
    },
    changed() {},
    presence(pageId) {
      const at = editingNow.get(pageId);
      handlers?.onPresence(pageId, at && Date.now() - at < 60_000 ? [{ email: COLLEAGUE, at }] : []);
    },
  },
};
