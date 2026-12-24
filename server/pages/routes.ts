import type { Hono } from "hono";
import { normalizeWorkspace } from "../../shared/frontmatter.ts";
import type { Db } from "../db.ts";
import { removeFile } from "../files/remove.ts";
import { who } from "../http/user.ts";
import type { Hub } from "../live.ts";

const MAX_BODY = 2 * 1024 * 1024;

/** ページの保存・削除・ゴミ箱・履歴 */
export function pageRoutes(app: Hono, db: Db, hub: Hub, dataDir: string) {
  app.put("/api/pages/:id", async (c) => {
    const id = c.req.param("id");
    const text = await c.req.text();
    if (text.length > MAX_BODY) return c.json({ error: "too large" }, 413);
    const b = JSON.parse(text) as { title?: unknown; body?: unknown; folder?: unknown; pinned?: unknown; createdAt?: unknown; baseEtag?: unknown; keep?: unknown };
    if (!/^[0-9A-Za-z]{10,40}$/.test(id) || typeof b.title !== "string" || typeof b.body !== "string") return c.json({ error: "bad request" }, 400);
    const res = db.save(
      {
        id,
        title: b.title.slice(0, 300),
        body: b.body,
        folder: typeof b.folder === "string" ? normalizeWorkspace(b.folder) : null,
        pinned: !!b.pinned,
        createdAt: typeof b.createdAt === "number" ? b.createdAt : Date.now(),
      },
      typeof b.baseEtag === "string" ? b.baseEtag : null,
      who(c.req.header("x-user")),
      Date.now(),
      b.keep === true,
    );
    if (!res.ok) return c.json({ current: res.current }, 409);
    hub.broadcast({ type: "changed", pageId: id }, c.req.header("x-client"));
    return c.json({ etag: res.page.etag, itemId: id, updatedAt: res.page.updatedAt });
  });

  app.delete("/api/pages/:id", (c) => {
    const id = c.req.param("id");
    if (db.trash(id, who(c.req.header("x-user")))) hub.broadcast({ type: "changed", pageId: id }, c.req.header("x-client"));
    return c.body(null, 204);
  });

  app.get("/api/trash", (c) => c.json(db.listTrash()));
  app.post("/api/trash/:id/restore", (c) => {
    const p = db.restore(c.req.param("id"));
    if (!p) return c.json({ error: "not found" }, 404);
    hub.broadcast({ type: "changed", pageId: p.id }, c.req.header("x-client"));
    return c.json(p);
  });

  // ゴミ箱のページを、30日を待たずに完全に消す。このページだけで使っていた添付も消す
  app.delete("/api/trash/:id", (c) => {
    const id = c.req.param("id");
    const files = db.purgeOne(id);
    if (!files) return c.json({ error: "not found" }, 404);
    for (const name of files) removeFile(db, dataDir, name);
    console.info(`[purge] ${who(c.req.header("x-user"))} がゴミ箱のページ ${id} と添付 ${files.length} 件を完全に削除`);
    return c.body(null, 204);
  });

  app.get("/api/pages/:id/versions", (c) => c.json(db.versions(c.req.param("id"))));
  app.post("/api/pages/:id/versions", async (c) => {
    const text = await c.req.text();
    if (text.length > MAX_BODY) return c.json({ error: "too large" }, 413);
    const b = JSON.parse(text) as { title?: unknown; body?: unknown };
    if (typeof b.title !== "string" || typeof b.body !== "string") return c.json({ error: "bad request" }, 400);
    return db.addVersion(c.req.param("id"), b.title.slice(0, 300), b.body, who(c.req.header("x-user"))) ? c.body(null, 204) : c.json({ error: "not found" }, 404);
  });
  app.get("/api/pages/:id/versions/:vid", (c) => {
    const v = db.version(c.req.param("id"), c.req.param("vid"));
    return v ? c.json(v) : c.json({ error: "not found" }, 404);
  });
}
