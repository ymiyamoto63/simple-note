import { jsonFields } from "../http/json.ts";
import { type App, who } from "../http/user.ts";

/** server はサーバーの処理、screen は利用者の画面、stopped は前回の止まり方 */
export type ErrorKind = "server" | "screen" | "stopped";

const HOUR = 3600_000;
/** 1人の画面から1時間に受け取る件数。同じエラーが続いても、記録をあふれさせない */
const MAX_PER_HOUR = 20;
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** 利用者の画面で起きたエラーを受け取り、サーバーの記録に残す */
export function screenErrorRoute(app: App, onError: (message: string) => void) {
  const recent = new Map<string, { since: number; count: number }>();
  app.post("/api/errors", async (c) => {
    const b = jsonFields(await c.req.text());
    const message = text(b.message, 300);
    if (!message) return c.json({ error: "bad request" }, 400);
    const { id } = c.get("user");
    const now = Date.now();
    const seen = recent.get(id);
    const r = seen && now - seen.since < HOUR ? seen : { since: now, count: 0 };
    recent.set(id, r);
    if (++r.count > MAX_PER_HOUR) return c.body(null, 204);
    console.error(`[screen] ${who(c)} の画面: ${message}\n場所 ${text(b.path, 200)}　版 ${text(b.version, 40)}　${(c.req.header("user-agent") ?? "").slice(0, 200)}\n${text(b.stack, 2000)}`);
    onError(message);
    return c.body(null, 204);
  });
}
