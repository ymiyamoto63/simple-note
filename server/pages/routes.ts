import type { Context } from "hono";
import { normalizeWorkspace } from "../../shared/frontmatter.ts";
import type { Db } from "../db.ts";
import { removeFile } from "../files/remove.ts";
import { jsonFields } from "../http/json.ts";
import { oldPage } from "../http/oldScreens.ts";
import { type App, type Env, who } from "../http/user.ts";
import type { Hub } from "../live.ts";

const MAX_BODY = 2 * 1024 * 1024;

const folders = (v: unknown) => (Array.isArray(v) ? v.slice(0, 5000).flatMap((x) => (typeof x === "string" ? (normalizeWorkspace(x) ?? []) : [])) : []);

/** [名前, 位置] の並び。位置が null なら名前の順に戻す */
const places = (v: unknown) =>
  (Array.isArray(v) ? v.slice(0, 5000) : []).flatMap((x): [string, number | null][] => {
    const [path, position]: unknown[] = Array.isArray(x) ? x : [];
    const ws = typeof path === "string" ? normalizeWorkspace(path) : null;
    return ws && (typeof position === "number" || position === null) ? [[ws, position]] : [];
  });

/** [名前, ノートブックか] の並び */
const marks = (v: unknown) =>
  (Array.isArray(v) ? v.slice(0, 5000) : []).flatMap((x): [string, boolean][] => {
    const [path, on]: unknown[] = Array.isArray(x) ? x : [];
    const ws = typeof path === "string" ? normalizeWorkspace(path) : null;
    return ws && typeof on === "boolean" ? [[ws, on]] : [];
  });

/** 記録に書く時の、ページの呼び方 */
const named = (id: string, title: string) => `ページ「${title || "無題"}」（${id}）`;

/** 届いた本文を項目に分けて読む。大きすぎれば null（413 を返す） */
async function readFields(c: Context<Env>) {
  const text = await c.req.text();
  return text.length > MAX_BODY ? null : jsonFields(text);
}

/** ページの保存・削除・ゴミ箱・履歴と、残しておくワークスペース */
export function pageRoutes(app: App, db: Db, hub: Hub, dataDir: string) {
  app.put("/api/pages/:id", async (c) => {
    const id = c.req.param("id");
    const b = await readFields(c);
    if (!b) return c.json({ error: "too large" }, 413);
    if (!/^[0-9A-Za-z]{10,40}$/.test(id) || typeof b.title !== "string" || typeof b.body !== "string") return c.json({ error: "bad request" }, 400);
    const res = db.save(
      {
        id,
        title: b.title.slice(0, 300),
        body: b.body,
        folder: typeof b.folder === "string" ? normalizeWorkspace(b.folder) : null,
        position: typeof b.position === "number" || b.position === null ? b.position : undefined,
        pinned: !!b.pinned,
        createdAt: typeof b.createdAt === "number" ? b.createdAt : Date.now(),
      },
      typeof b.baseEtag === "string" ? b.baseEtag : null,
      who(c),
      Date.now(),
      b.keep === true,
    );
    if (!res.ok) return c.json({ current: res.current && oldPage(res.current) }, 409);
    if (res.created) console.info(`[pages] ${who(c)} が${named(id, res.page.title)}を作成`);
    hub.broadcast({ type: "changed", pageId: id }, c.req.header("x-client"));
    return c.json(oldPage({ id, etag: res.page.etag, updatedAt: res.page.updatedAt }));
  });

  app.delete("/api/pages/:id", (c) => {
    const id = c.req.param("id");
    const title = db.page(id)?.title ?? "";
    if (db.trash(id, who(c))) {
      console.info(`[pages] ${who(c)} が${named(id, title)}をゴミ箱へ移動`);
      hub.broadcast({ type: "changed", pageId: id }, c.req.header("x-client"));
    }
    return c.body(null, 204);
  });

  // 頼んだ本人にも知らせる（行き違いで取りに行っていた古い一覧に戻らないように）
  app.post("/api/workspaces", async (c) => {
    const b = await readFields(c);
    if (!b) return c.json({ error: "too large" }, 413);
    const [add, remove] = [folders(b.add), folders(b.remove)];
    if (db.changeWorkspaces(add, remove, places(b.order), marks(b.notebooks))) {
      if (add.length || remove.length) console.info(`[workspaces] ${who(c)} が変更${add.length ? `　追加: ${add.join("、")}` : ""}${remove.length ? `　削除: ${remove.join("、")}` : ""}`);
      hub.broadcast({ type: "changed" });
    }
    return c.body(null, 204);
  });

  app.get("/api/trash", (c) => c.json(db.listTrash().map(oldPage)));
  app.post("/api/trash/:id/restore", (c) => {
    const p = db.restore(c.req.param("id"));
    if (!p) return c.json({ error: "not found" }, 404);
    console.info(`[pages] ${who(c)} が${named(p.id, p.title)}をゴミ箱から戻した`);
    hub.broadcast({ type: "changed", pageId: p.id }, c.req.header("x-client"));
    return c.json(oldPage(p));
  });

  // ゴミ箱のページを、30日を待たずに完全に消す。このページだけで使っていた添付も消す
  app.delete("/api/trash/:id", (c) => {
    const id = c.req.param("id");
    const title = db.listTrash().find((t) => t.id === id)?.title ?? "";
    const files = db.purgeOne(id);
    if (!files) return c.json({ error: "not found" }, 404);
    for (const name of files) removeFile(db, dataDir, name);
    console.info(`[purge] ${who(c)} がゴミ箱の${named(id, title)}と添付 ${files.length} 件を完全に削除`);
    return c.body(null, 204);
  });

  app.get("/api/pages/:id/versions", (c) => c.json(db.versions(c.req.param("id"))));
  app.post("/api/pages/:id/versions", async (c) => {
    const b = await readFields(c);
    if (!b) return c.json({ error: "too large" }, 413);
    if (typeof b.title !== "string" || typeof b.body !== "string") return c.json({ error: "bad request" }, 400);
    return db.addVersion(c.req.param("id"), b.title.slice(0, 300), b.body, who(c)) ? c.body(null, 204) : c.json({ error: "not found" }, 404);
  });
  // その時刻の本文。まだページが無かった時は null
  app.get("/api/pages/:id/at/:time", (c) => {
    const at = Number(c.req.param("time"));
    return Number.isFinite(at) ? c.json({ body: db.bodyAt(c.req.param("id"), at) }) : c.json({ error: "bad request" }, 400);
  });
  app.get("/api/pages/:id/versions/:vid", (c) => {
    const v = db.version(c.req.param("id"), c.req.param("vid"));
    return v ? c.json(v) : c.json({ error: "not found" }, 404);
  });
}
