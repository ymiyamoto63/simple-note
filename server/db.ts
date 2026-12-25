import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { ancestors } from "../shared/frontmatter.ts";
import type { Member, Page, PageFile, Profile, ReadAsk, TrashItem, VersionMeta } from "../shared/types.ts";

/**
 * 正本はこの SQLite ファイル1つ（/data/notes.db）。
 * seq は書き込みごとに増える通し番号で、ブラウザは「前回の seq より後」だけを取りに来る。
 */
const SNAPSHOT_GAP_MS = 10 * 60_000;
const TRASH_DAYS = 30;

/** 画面へ渡す列。パスワードは含めない。画像の URL は、中身が変わると変わる（ブラウザが前の画像を出し続けない） */
const MEMBER = `id, email, name, department, title, rank, extension, about,
  COALESCE((SELECT '/api/avatars/' || user_id || '?v=' || hash FROM avatars WHERE user_id = users.id), '') AS avatar`;

/** type は配る時の content-type、hash は中身から作った印 */
export type Avatar = { hash: string; type: string; data: Uint8Array<ArrayBuffer> };

type Row = {
  id: string;
  title: string;
  body: string;
  folder: string | null;
  position: number | null;
  pinned: number;
  version: number;
  updated_by: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  deleted_by: string | null;
  seq: number;
};

export type Epoch = { id: string; at: number };
export type SaveInput = Pick<Page, "id" | "title" | "body" | "folder" | "position" | "pinned" | "createdAt">;
export type SaveOutcome = { ok: true; page: Page; /** 新しいページか */ created: boolean } | { ok: false; current: Page | null };

const toPage = (r: Row): Page => ({
  id: r.id,
  title: r.title,
  body: r.body,
  folder: r.folder,
  position: r.position,
  pinned: !!r.pinned,
  etag: String(r.version),
  updatedBy: r.updated_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** 本文にある添付と、そのリンクの表示名 */
function filesIn(body: string): { name: string; label: string }[] {
  if (!body.includes("/f/")) return [];
  return [...body.matchAll(/(?:\[([^\]\n]*)\]\()?\/f\/([0-9a-f]{32}(?:\.[a-z0-9]{1,8})?)/g)].map(([, label = "", name = ""]) => ({ name, label }));
}

export class Db {
  readonly sql: DatabaseSync;

  constructor(file: string) {
    this.sql = new DatabaseSync(file);
    this.sql.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL; -- 停電しても、「保存した」と返した分を失わない（1回の保存が 0.3 ミリ秒ほど延びるだけ）
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS pages (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, folder TEXT, tags TEXT NOT NULL DEFAULT '[]', -- tags は廃止（過去の値を消さないよう列だけ残す）
        pinned INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL, updated_by TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, deleted_by TEXT, seq INTEGER NOT NULL,
        position REAL
      );
      CREATE INDEX IF NOT EXISTS pages_seq ON pages(seq);
      CREATE TABLE IF NOT EXISTS versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, page_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
        author TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS versions_page ON versions(page_id, created_at);
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, size INTEGER NOT NULL, created_at INTEGER NOT NULL, exported INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS exports (page_id TEXT PRIMARY KEY, path TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS purged (id TEXT PRIMARY KEY, seq INTEGER NOT NULL);
      -- 完全に消した添付。バックアップと SharePoint からも消し終えたかを覚える（backup_after より後に消す）
      CREATE TABLE IF NOT EXISTS removed_files (name TEXT PRIMARY KEY, backup_after INTEGER NOT NULL, in_backup INTEGER NOT NULL DEFAULT 1, in_sharepoint INTEGER NOT NULL DEFAULT 1);
      -- 読んだ確認。names は頼まれた人（JSON の配列）
      CREATE TABLE IF NOT EXISTS read_asks (page_id TEXT PRIMARY KEY, by_name TEXT NOT NULL, at INTEGER NOT NULL, names TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS read_marks (page_id TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (page_id, name));
      -- アカウントとプロファイル。ページや確認の記録とは、これまでどおり名前でつながる
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, name TEXT NOT NULL, department TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
        rank TEXT NOT NULL DEFAULT '', extension TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
      );
      -- プロファイル画像。ページの添付（files）と違い、書き出しやコピーには含めない
      CREATE TABLE IF NOT EXISTS avatars (user_id TEXT PRIMARY KEY, hash TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL);
      -- ログイン中のブラウザ。token は控えのハッシュだけで、このファイルを読まれてもなりすませない
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, seen_at INTEGER NOT NULL);
      -- 残しておくワークスペース（途中の段も1行ずつ）。ページの置き場所は pages.folder が決め、ここは空になっても消さないための一覧
      CREATE TABLE IF NOT EXISTS workspaces (path TEXT PRIMARY KEY, position REAL, notebook INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS meetings (insight_id TEXT PRIMARY KEY, page_id TEXT, at INTEGER NOT NULL);
    `);
    // 並べ替えができる前に作られた DB（戻したバックアップも）には、位置の列が無い
    for (const table of ["pages", "workspaces"]) {
      if (!this.sql.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = 'position'").get(table)) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN position REAL`);
    }
    // ノートブックができる前に作られた DB には、その印の列が無い
    if (!this.sql.prepare("SELECT 1 FROM pragma_table_info('workspaces') WHERE name = 'notebook'").get()) this.sql.exec("ALTER TABLE workspaces ADD COLUMN notebook INTEGER NOT NULL DEFAULT 0");
    // ワークスペースを覚え始める前の DB（戻したバックアップも）では、今ページのある所から始める
    if (this.get("workspacesSeq") === null) {
      this.set("workspacesSeq", 0);
      const used = this.sql.prepare("SELECT DISTINCT folder FROM pages WHERE deleted_at IS NULL AND folder IS NOT NULL").all() as { folder: string }[];
      this.changeWorkspaces(used.map((r) => r.folder), []);
    }
  }

  /**
   * この DB の「系譜」。バックアップには別の id を付けておくので、戻すと変わり、ブラウザは全件を取り直す
   * （戻した後に seq が前と同じ番号まで進んでも、食い違いに気付ける）。at はバックアップを取った時刻
   */
  get epoch(): Epoch {
    const cur = this.get<Epoch>("epoch");
    if (cur) return cur;
    const next = { id: randomUUID(), at: Date.now() };
    this.set("epoch", next);
    return next;
  }

  get<T = string>(k: string): T | null {
    const r = this.sql.prepare("SELECT v FROM kv WHERE k = ?").get(k) as { v: string } | undefined;
    return r ? (JSON.parse(r.v) as T) : null;
  }
  set(k: string, v: unknown) {
    this.sql.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, JSON.stringify(v));
  }

  private nextSeq(): number {
    const n = (this.get<number>("seq") ?? 0) + 1;
    this.set("seq", n);
    return n;
  }
  get seq() {
    return this.get<number>("seq") ?? 0;
  }

  /** 前のバックアップから、書いた物が増えたかを見分ける印（ログインの記録や設定だけの変化は含めない） */
  changeMark(): string {
    const r = this.sql.prepare("SELECT (SELECT max(id) FROM versions) AS v, (SELECT count(*) FROM users) AS u, (SELECT count(*) || '/' || COALESCE(max(at), 0) FROM read_marks) AS m, (SELECT count(*) || '/' || COALESCE(max(at), 0) FROM read_asks) AS a").get() ?? {};
    return [this.seq, ...Object.values(r)].join(" ");
  }

  private row(id: string) {
    return this.sql.prepare("SELECT * FROM pages WHERE id = ?").get(id) as Row | undefined;
  }
  page(id: string): Page | null {
    const r = this.row(id);
    return r && r.deleted_at == null ? toPage(r) : null;
  }

  /** 全ページの題名など。body は、先頭にメタデータ（OKF）らしいものがあるページだけ入れる */
  pageHeads() {
    return this.sql
      .prepare("SELECT id, title, folder, CASE WHEN substr(body, 1, 3) = '---' THEN body ELSE '' END AS body FROM pages WHERE deleted_at IS NULL")
      .all() as { id: string; title: string; folder: string | null; body: string }[];
  }

  /** 残しておくワークスペースに足す（上の段も含む）。増えたら true */
  private keepWorkspaces(paths: string[]): boolean {
    const add = this.sql.prepare("INSERT OR IGNORE INTO workspaces (path) VALUES (?)");
    let n = 0;
    for (const path of paths) for (const ws of ancestors(path)) n += Number(add.run(ws).changes);
    return n > 0;
  }

  /** 残しておくワークスペースと、その並び順・ノートブックの印を変える。先に外してから足す。もう無い物の並び順と印は捨てる。変わったら true */
  changeWorkspaces(add: string[], remove: string[], order: [string, number | null][] = [], notebooks: [string, boolean][] = []): boolean {
    this.sql.exec("BEGIN IMMEDIATE");
    try {
      const drop = this.sql.prepare("DELETE FROM workspaces WHERE path = ?");
      let n = 0;
      for (const ws of remove) n += Number(drop.run(ws).changes);
      const place = this.sql.prepare("UPDATE workspaces SET position = ?1 WHERE path = ?2 AND position IS NOT ?1");
      const added = this.keepWorkspaces(add);
      for (const [ws, position] of order) n += Number(place.run(position, ws).changes);
      const mark = this.sql.prepare("UPDATE workspaces SET notebook = ?1 WHERE path = ?2 AND notebook IS NOT ?1");
      for (const [ws, on] of notebooks) n += Number(mark.run(Number(on), ws).changes);
      const changed = added || n > 0;
      if (changed) this.set("workspacesSeq", this.nextSeq());
      this.sql.exec("COMMIT");
      return changed;
    } catch (e) {
      this.sql.exec("ROLLBACK");
      throw e;
    }
  }

  /** since より後に変わったページ。消えたものは removed に、ワークスペースの一覧は変わった時だけ全部が入る */
  changes(since: number) {
    const rows = this.sql.prepare("SELECT * FROM pages WHERE seq > ? ORDER BY seq").all(since) as Row[];
    const pages: Page[] = [];
    const removed: string[] = [];
    for (const r of rows) {
      if (r.deleted_at != null) {
        if (since > 0) removed.push(r.id);
      } else pages.push(toPage(r));
    }
    // 30日より長く開いていなかった端末にも、完全に消したページを伝える
    if (since > 0) for (const r of this.sql.prepare("SELECT id FROM purged WHERE seq > ?").all(since) as { id: string }[]) removed.push(r.id);
    const kept =
      since === 0 || (this.get<number>("workspacesSeq") ?? 0) > since ? (this.sql.prepare("SELECT path, position, notebook FROM workspaces ORDER BY path").all() as { path: string; position: number | null; notebook: number }[]) : undefined;
    const workspaces = kept?.map((r) => r.path);
    const workspaceOrder = kept?.flatMap((r): [string, number][] => (r.position === null ? [] : [[r.path, r.position]]));
    const notebooks = kept?.flatMap((r) => (r.notebook ? [r.path] : []));
    return { pages, removed, workspaces, workspaceOrder, notebooks, seq: this.seq, epoch: this.epoch };
  }

  /**
   * 保存。baseEtag が今の版と違えば競合として今の中身を返す（ブラウザ側で3方向マージする）。
   * 履歴は「前回の控えから10分経った」か「書いた人が替わった」ときだけ前の版を控える。
   * 並べ替えただけの時は、書いた人と更新日時を変えない。
   * keep なら必ず控える（履歴から戻す・ぶつかった時に相手の版を選ぶ、のように前の版を丸ごと置き換える時）。
   */
  save(p: SaveInput, baseEtag: string | null, author: string, now = Date.now(), keep = false): SaveOutcome {
    this.sql.exec("BEGIN IMMEDIATE");
    try {
      const cur = this.row(p.id);
      const deleted = cur?.deleted_at != null;
      // ゴミ箱のページ: まず「消えている」と返す。版なし（baseEtag = null）で送り直してきたら、書いた内容を失わないよう元に戻して保存する
      if (deleted && baseEtag !== null) {
        this.sql.exec("ROLLBACK");
        return { ok: false, current: null };
      }
      if (cur && !deleted && String(cur.version) !== baseEtag) {
        this.sql.exec("ROLLBACK");
        return { ok: false, current: toPage(cur) };
      }
      const seq = this.nextSeq();
      // 置き場所が変わった時だけ足す。毎回足すと、ほかの人が名前を変えている最中の保存で、前の名前が戻ってしまう
      if (p.folder && (!cur || deleted || p.folder !== cur.folder) && this.keepWorkspaces([p.folder])) this.set("workspacesSeq", seq);
      if (!cur) {
        this.sql.prepare("DELETE FROM purged WHERE id = ?").run(p.id);
        this.sql
          .prepare("INSERT INTO pages (id, title, body, folder, position, pinned, version, updated_by, created_at, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)")
          .run(p.id, p.title, p.body, p.folder, p.position ?? null, p.pinned ? 1 : 0, author, p.createdAt || now, now, seq);
      } else {
        const last = this.sql.prepare("SELECT created_at FROM versions WHERE page_id = ? ORDER BY created_at DESC LIMIT 1").get(p.id) as { created_at: number } | undefined;
        const changedText = cur.title !== p.title || cur.body !== p.body;
        if (changedText && (keep || deleted || cur.updated_by !== author || now - (last?.created_at ?? cur.created_at) >= SNAPSHOT_GAP_MS)) {
          this.sql.prepare("INSERT INTO versions (page_id, title, body, author, created_at) VALUES (?, ?, ?, ?, ?)").run(p.id, cur.title, cur.body, cur.updated_by, cur.updated_at);
        }
        // 位置を送ってこない以前の画面からは、置き場所が同じなら今の位置を残す
        const position = p.position !== undefined ? p.position : p.folder === cur.folder ? cur.position : null;
        const onlyOrder = !deleted && !changedText && p.folder === cur.folder && position !== cur.position;
        this.sql
          .prepare("UPDATE pages SET title = ?, body = ?, folder = ?, position = ?, pinned = ?, version = version + 1, updated_by = ?, updated_at = ?, seq = ?, deleted_at = NULL, deleted_by = NULL WHERE id = ?")
          .run(p.title, p.body, p.folder, position, p.pinned ? 1 : 0, onlyOrder ? cur.updated_by : author, onlyOrder ? cur.updated_at : now, seq, p.id);
      }
      const saved = this.row(p.id);
      if (!saved) throw new Error("保存したページを読めませんでした");
      this.sql.exec("COMMIT");
      return { ok: true, page: toPage(saved), created: !cur };
    } catch (e) {
      this.sql.exec("ROLLBACK");
      throw e;
    }
  }

  trash(id: string, by: string, now = Date.now()) {
    const r = this.row(id);
    if (!r || r.deleted_at != null) return false;
    this.sql.prepare("UPDATE pages SET deleted_at = ?, deleted_by = ?, seq = ? WHERE id = ?").run(now, by, this.nextSeq(), id);
    return true;
  }

  restore(id: string): Page | null {
    const r = this.row(id);
    if (!r) return null;
    this.sql.prepare("UPDATE pages SET deleted_at = NULL, deleted_by = NULL, version = version + 1, seq = ? WHERE id = ?").run(this.nextSeq(), id);
    if (r.folder) this.changeWorkspaces([r.folder], []);
    return this.page(id);
  }

  listTrash(): TrashItem[] {
    const rows = this.sql.prepare("SELECT id, title, deleted_at, deleted_by FROM pages WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC").all() as Row[];
    return rows.map((r) => ({ id: r.id, title: r.title, deletedAt: r.deleted_at ?? 0, deletedBy: r.deleted_by ?? "" }));
  }

  /** ゴミ箱に30日あったページと、その履歴を消す。files は、もうどのページでも使っていない添付 */
  purge(now = Date.now()) {
    const ids = (this.sql.prepare("SELECT id FROM pages WHERE deleted_at < ?").all(now - TRASH_DAYS * 86400_000) as { id: string }[]).map((r) => r.id);
    return { pages: ids.length, files: this.drop(ids) };
  }

  /** ゴミ箱のページを今すぐ消す。ゴミ箱に無ければ null */
  purgeOne(id: string): string[] | null {
    return this.row(id)?.deleted_at == null ? null : this.drop([id]);
  }

  /** ページと履歴を消す。消したことは id だけ残す。返り値は、もうどのページでも使っていない添付 */
  private drop(ids: string[]): string[] {
    const files = new Set<string>();
    this.sql.exec("BEGIN IMMEDIATE");
    try {
      for (const id of ids) {
        for (const text of this.texts(id)) for (const f of filesIn(text)) files.add(f.name);
        this.sql.prepare("INSERT OR REPLACE INTO purged (id, seq) SELECT id, seq FROM pages WHERE id = ?").run(id);
        this.sql.prepare("DELETE FROM versions WHERE page_id = ?").run(id);
        this.sql.prepare("DELETE FROM read_asks WHERE page_id = ?").run(id);
        this.sql.prepare("DELETE FROM read_marks WHERE page_id = ?").run(id);
        this.sql.prepare("DELETE FROM pages WHERE id = ?").run(id);
      }
      this.sql.exec("COMMIT");
    } catch (e) {
      this.sql.exec("ROLLBACK");
      throw e;
    }
    return [...files].filter((name) => this.hasFile(name) && !this.pagesUsing(name).length);
  }

  /** 今の本文と、履歴の本文（新しい順） */
  private texts(id: string): string[] {
    const rows = this.sql.prepare("SELECT body FROM pages WHERE id = ?").all(id).concat(this.sql.prepare("SELECT body FROM versions WHERE page_id = ? ORDER BY created_at DESC").all(id));
    return (rows as { body: string }[]).map((r) => r.body);
  }

  /** 添付を使っているページ（ゴミ箱と履歴も含む） */
  private pagesUsing(name: string): string[] {
    const used = this.sql.prepare("SELECT id FROM pages WHERE instr(body, ?1) UNION SELECT page_id FROM versions WHERE instr(body, ?1)").all(`/f/${name}`) as { id: string }[];
    return used.map((r) => r.id);
  }

  private hasFile(name: string) {
    return !!this.sql.prepare("SELECT 1 FROM files WHERE name = ?").get(name);
  }

  /** ページと、その履歴で使っている添付。もう消したものは含まない */
  pageFiles(id: string): PageFile[] {
    const out = new Map<string, PageFile>();
    this.texts(id).forEach((text, i) => {
      for (const { name, label } of filesIn(text)) {
        const known = out.get(name);
        if (known) known.label ||= label;
        else {
          const file = this.sql.prepare("SELECT size FROM files WHERE name = ?").get(name) as { size: number } | undefined;
          if (file) out.set(name, { name, label, size: file.size, current: i === 0, others: this.pagesUsing(name).filter((p) => p !== id).length });
        }
      }
    });
    return [...out.values()];
  }

  removeFile(name: string, backupAfter: number) {
    this.sql.prepare("DELETE FROM files WHERE name = ?").run(name);
    this.sql.prepare("INSERT OR REPLACE INTO removed_files (name, backup_after) VALUES (?, ?)").run(name, backupAfter);
  }

  /** 消した添付のうち、バックアップか SharePoint にまだ残っているもの */
  removedFiles(where: "backup" | "sharepoint", now = Date.now()): string[] {
    const sql = where === "backup" ? "SELECT name FROM removed_files WHERE in_backup = 1 AND backup_after <= ?" : "SELECT name FROM removed_files WHERE in_sharepoint = 1 AND ? > 0";
    return (this.sql.prepare(sql).all(now) as { name: string }[]).map((r) => r.name);
  }
  fileRemovedFrom(where: "backup" | "sharepoint", name: string) {
    this.sql.prepare(`UPDATE removed_files SET ${where === "backup" ? "in_backup" : "in_sharepoint"} = 0 WHERE name = ?`).run(name);
  }
  isRemovedFile(name: string) {
    return !!this.sql.prepare("SELECT 1 FROM removed_files WHERE name = ?").get(name);
  }

  /** 書いたことのある人（履歴に残っている分も）と、アカウントを作った人の名前 */
  names(): string[] {
    return (this.sql.prepare("SELECT updated_by AS n FROM pages UNION SELECT author FROM versions UNION SELECT name FROM users").all() as { n: string }[]).map((r) => r.n);
  }

  /** ページは変えずに、使われなかった版を履歴に残す */
  addVersion(id: string, title: string, body: string, author: string, now = Date.now()) {
    if (!this.row(id)) return false;
    this.sql.prepare("INSERT INTO versions (page_id, title, body, author, created_at) VALUES (?, ?, ?, ?, ?)").run(id, title, body, author, now);
    return true;
  }

  versions(id: string): VersionMeta[] {
    const rows = this.sql.prepare("SELECT id, author, created_at FROM versions WHERE page_id = ? ORDER BY created_at DESC LIMIT 200").all(id) as { id: number; author: string; created_at: number }[];
    return rows.map((r) => ({ id: String(r.id), author: r.author, createdAt: r.created_at }));
  }
  version(id: string, vid: string) {
    return (this.sql.prepare("SELECT title, body FROM versions WHERE page_id = ? AND id = ?").get(id, Number(vid)) as { title: string; body: string } | undefined) ?? null;
  }

  /** 読んだ確認。ゴミ箱にあるページの分は除く */
  readAsks(): ReadAsk[] {
    const marks = new Map<string, ReadAsk["reads"]>();
    for (const m of this.sql.prepare("SELECT page_id, name, at FROM read_marks ORDER BY at").all() as { page_id: string; name: string; at: number }[]) {
      marks.set(m.page_id, [...(marks.get(m.page_id) ?? []), { name: m.name, at: m.at }]);
    }
    const asks = this.sql.prepare("SELECT a.* FROM read_asks a JOIN pages p ON p.id = a.page_id WHERE p.deleted_at IS NULL ORDER BY a.at DESC").all() as { page_id: string; by_name: string; at: number; names: string }[];
    return asks.map((a) => ({ pageId: a.page_id, by: a.by_name, at: a.at, names: JSON.parse(a.names) as string[], reads: marks.get(a.page_id) ?? [] }));
  }
  /** 頼み直すと、前に押した分は数え直しになる */
  askRead(id: string, by: string, names: string[], now = Date.now()) {
    if (!this.page(id)) return false;
    this.endRead(id);
    this.sql.prepare("INSERT INTO read_asks (page_id, by_name, at, names) VALUES (?, ?, ?, ?)").run(id, by, now, JSON.stringify(names));
    return true;
  }
  endRead(id: string) {
    this.sql.prepare("DELETE FROM read_marks WHERE page_id = ?").run(id);
    this.sql.prepare("DELETE FROM read_asks WHERE page_id = ?").run(id);
  }
  markRead(id: string, name: string, on: boolean, now = Date.now()) {
    if (!this.sql.prepare("SELECT 1 FROM read_asks WHERE page_id = ?").get(id)) return false;
    if (on) this.sql.prepare("INSERT OR IGNORE INTO read_marks (page_id, name, at) VALUES (?, ?, ?)").run(id, name, now);
    else this.sql.prepare("DELETE FROM read_marks WHERE page_id = ? AND name = ?").run(id, name);
    return true;
  }

  members(): Member[] {
    return this.sql.prepare(`SELECT ${MEMBER} FROM users ORDER BY created_at`).all() as Member[];
  }
  /** ログインする時に照らし合わせる */
  login(email: string) {
    return (this.sql.prepare("SELECT id, password FROM users WHERE email = ?").get(email) as { id: string; password: string } | undefined) ?? null;
  }
  addUser(u: Member & { password: string }, now = Date.now()) {
    this.sql
      .prepare("INSERT INTO users (id, email, password, name, department, title, rank, extension, about, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(u.id, u.email, u.password, u.name, u.department, u.title, u.rank, u.extension, u.about, now);
  }
  setProfile(id: string, p: Profile) {
    this.sql.prepare("UPDATE users SET name = ?, department = ?, title = ?, rank = ?, extension = ?, about = ? WHERE id = ?").run(p.name, p.department, p.title, p.rank, p.extension, p.about, id);
  }
  avatar(userId: string) {
    return (this.sql.prepare("SELECT hash, type, data FROM avatars WHERE user_id = ?").get(userId) as Avatar | undefined) ?? null;
  }
  /** null なら画像を外す */
  setAvatar(userId: string, a: Avatar | null) {
    if (a) this.sql.prepare("INSERT OR REPLACE INTO avatars (user_id, hash, type, data) VALUES (?, ?, ?, ?)").run(userId, a.hash, a.type, a.data);
    else this.sql.prepare("DELETE FROM avatars WHERE user_id = ?").run(userId);
  }
  /** パスワードを変える。keep のほかのブラウザは、ログインし直しになる */
  setPassword(id: string, password: string, keep = "") {
    this.sql.prepare("UPDATE users SET password = ? WHERE id = ?").run(password, id);
    this.sql.prepare("DELETE FROM sessions WHERE user_id = ? AND token <> ?").run(id, keep);
  }
  /** アカウントを消す。書いたページと名前の記録は残る */
  removeUser(id: string) {
    this.sql.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    this.setAvatar(id, null);
    this.sql.prepare("DELETE FROM users WHERE id = ?").run(id);
  }

  addSession(token: string, userId: string, now = Date.now()) {
    this.sql.prepare("INSERT INTO sessions (token, user_id, seen_at) VALUES (?, ?, ?)").run(token, userId, now);
  }
  /** after より後に使ったログインだけを認める */
  session(token: string, after: number) {
    const r = this.sql.prepare("SELECT user_id, seen_at FROM sessions WHERE token = ? AND seen_at > ?").get(token, after) as { user_id: string; seen_at: number } | undefined;
    const user = r && (this.sql.prepare(`SELECT ${MEMBER} FROM users WHERE id = ?`).get(r.user_id) as Member | undefined);
    return user ? { user, seenAt: r.seen_at } : null;
  }
  touchSession(token: string, now: number) {
    this.sql.prepare("UPDATE sessions SET seen_at = ? WHERE token = ?").run(now, token);
  }
  removeSession(token: string) {
    this.sql.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  }
  dropSessions(before: number) {
    this.sql.prepare("DELETE FROM sessions WHERE seen_at <= ?").run(before);
  }

  addFile(name: string, size: number) {
    this.sql.prepare("DELETE FROM removed_files WHERE name = ?").run(name); // 消した後に、同じ物をもう一度貼った
    this.sql.prepare("INSERT OR IGNORE INTO files (name, size, created_at) VALUES (?, ?, ?)").run(name, size, Date.now());
  }
}
