import type { Hono } from "hono";
import type { Db } from "../db.ts";
import { jsonFields } from "../http/json.ts";
import { userName, who } from "../http/user.ts";
import type { Hub } from "../live.ts";

/** 読んだ確認。押すたびにページの更新日時や履歴が動かないよう、本文には書かずに別に持つ */
export function readRoutes(app: Hono, db: Db, hub: Hub) {
  const readsChanged = () => hub.broadcast({ type: "reads" });
  app.get("/api/reads", (c) => c.json(db.readAsks()));
  app.put("/api/reads/:id", async (c) => {
    const b = jsonFields(await c.req.text());
    const names = Array.isArray(b.names) ? [...new Set(b.names.filter((n): n is string => typeof n === "string" && !!n.trim()).map(userName))].slice(0, 300) : [];
    if (!names.length) return c.json({ error: "bad request" }, 400);
    if (!db.askRead(c.req.param("id"), who(c.req.header("x-user")), names)) return c.json({ error: "not found" }, 404);
    readsChanged();
    return c.body(null, 204);
  });
  app.delete("/api/reads/:id", (c) => {
    db.endRead(c.req.param("id"));
    readsChanged();
    return c.body(null, 204);
  });
  for (const method of ["PUT", "DELETE"] as const) {
    app.on(method, "/api/reads/:id/mark", (c) => {
      if (!db.markRead(c.req.param("id"), who(c.req.header("x-user")), method === "PUT")) return c.json({ error: "not found" }, 404);
      readsChanged();
      return c.body(null, 204);
    });
  }
}
