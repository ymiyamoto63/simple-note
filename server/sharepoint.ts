import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dirFor, fileNameFor, relativeAttachmentLinks, serialize } from "../shared/frontmatter.ts";
import type { Db } from "./db.ts";
import { GraphError, type Graph } from "./graph.ts";

/**
 * SharePoint への自動コピー（片方向）。正本はサーバーの SQLite。
 * 前回のコピー以降に変わったページだけを .md で書き出す。SharePoint 側で編集しても取り込まない。
 *   /<フォルダ>/<タイトル>.md
 *   /attachments/<sha256>.<拡張子>
 * ゴミ箱に入れたページは SharePoint からも消す（SharePoint のごみ箱に93日残る）。
 */
export type CopyConfig = { site: string; library: string };

export function sharepointCopy(db: Db, graph: Graph, cfg: CopyConfig, dataDir: string, log = console) {
  let loc: { driveId: string } | null = null;
  let running = false;

  async function locate() {
    if (loc) return loc;
    const site = await graph.json<{ id: string }>(`/sites/${cfg.site}`);
    const drives = await graph.json<{ value: { id: string; name: string }[] }>(`/sites/${site.id}/drives?$select=id,name`);
    const d = drives.value.find((x) => x.name === cfg.library);
    if (!d) throw new Error(`SharePoint にドキュメントライブラリ「${cfg.library}」が見つかりません`);
    loc = { driveId: d.id };
    return loc;
  }

  const enc = (path: string) => path.split("/").map(encodeURIComponent).join("/");

  // 添付は100MBまでなので、単純アップロード（250MBまで）で足りる
  async function put(driveId: string, path: string, body: Buffer | string, type: string) {
    const res = await graph.raw(`/drives/${driveId}/root:/${enc(path)}:/content`, { method: "PUT", headers: { "content-type": type }, body: typeof body === "string" ? body : new Uint8Array(body) });
    if (!res.ok) throw new GraphError(res.status, `put ${path} ${res.status} ${await res.text()}`);
  }

  async function remove(driveId: string, path: string) {
    const res = await graph.raw(`/drives/${driveId}/root:/${enc(path)}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new GraphError(res.status, `delete ${path} ${res.status}`);
  }

  /** 1回分のコピー。戻り値は書いた件数 */
  async function run(): Promise<{ pages: number; files: number; removed: number }> {
    if (running) return { pages: 0, files: 0, removed: 0 };
    running = true;
    try {
      const { driveId } = await locate();
      const since = db.get<number>("sp:seq") ?? 0;
      const target = db.seq;
      const rows = db.sql.prepare("SELECT id, title, body, folder, pinned, created_at, deleted_at FROM pages WHERE seq > ? ORDER BY seq").all(since) as {
        id: string; title: string; body: string; folder: string | null; pinned: number; created_at: number; deleted_at: number | null;
      }[];
      const prevPath = (id: string) => (db.sql.prepare("SELECT path FROM exports WHERE page_id = ?").get(id) as { path: string } | undefined)?.path;
      const taken = new Set((db.sql.prepare("SELECT path FROM exports").all() as { path: string }[]).map((r) => r.path.toLowerCase()));
      let pages = 0;
      let removed = 0;
      for (const r of rows) {
        const old = prevPath(r.id);
        if (r.deleted_at != null) {
          if (old) {
            await remove(driveId, old);
            db.sql.prepare("DELETE FROM exports WHERE page_id = ?").run(r.id);
            taken.delete(old.toLowerCase());
            removed++;
          }
          continue;
        }
        const dir = dirFor(r.folder); // ワークスペースの入れ子はそのままフォルダの入れ子にする
        let path = dir + fileNameFor(r.title);
        // 同じ名前のページが別にあれば (2) を付ける。SharePoint は大文字小文字を区別しない
        const isOld = (x: string) => x.toLowerCase() === old?.toLowerCase();
        if (path !== old) {
          for (let n = 2; taken.has(path.toLowerCase()) && !isOld(path); n++) path = `${dir}${fileNameFor(r.title).replace(/\.md$/, "")} (${n}).md`;
        }
        const text = serialize({ id: r.id, title: r.title, body: r.body, folder: r.folder, pinned: !!r.pinned, createdAt: r.created_at });
        // 本文中の /f/… は SharePoint 上の attachments/… を指すように書き換える
        const rel = "../".repeat(dir.split("/").length - 1) + "attachments/";
        await put(driveId, path, relativeAttachmentLinks(text, rel), "text/markdown; charset=utf-8");
        if (old && !isOld(path)) {
          await remove(driveId, old);
          taken.delete(old.toLowerCase());
        }
        db.sql.prepare("INSERT INTO exports (page_id, path) VALUES (?, ?) ON CONFLICT(page_id) DO UPDATE SET path = excluded.path").run(r.id, path);
        taken.add(path.toLowerCase());
        pages++;
      }
      db.set("sp:seq", target);

      const files = db.sql.prepare("SELECT name FROM files WHERE exported = 0").all() as { name: string }[];
      for (const f of files) {
        await put(driveId, `attachments/${f.name}`, readFileSync(join(dataDir, "files", f.name)), "application/octet-stream");
        db.sql.prepare("UPDATE files SET exported = 1 WHERE name = ?").run(f.name);
      }
      if (pages || files.length || removed) log.info(`[sharepoint] ${pages} ページ・${files.length} 添付をコピー、${removed} 件を削除`);
      db.set("sp:last", { at: Date.now(), ok: true });
      return { pages, files: files.length, removed };
    } catch (e) {
      db.set("sp:last", { at: Date.now(), ok: false, error: String(e).slice(0, 300) });
      throw e;
    } finally {
      running = false;
    }
  }

  return { run };
}
