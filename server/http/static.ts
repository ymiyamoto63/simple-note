import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { MIME } from "./mime.ts";
import type { App } from "./user.ts";

/** ビルドした画面（dist/）を配る。ほかのどの経路にも当てはまらない時に使うので、最後に登録する */
export function staticRoutes(app: App, staticDir: string) {
  const root = resolve(staticDir);
  const index = () => readFileSync(join(root, "index.html"), "utf8");
  const isFile = (f: string) => f.startsWith(root + sep) && existsSync(f) && statSync(f).isFile();
  app.get("*", (c) => {
    const p = c.req.path;
    if (p.startsWith("/api/")) return c.notFound();
    const file = join(root, p);
    if (p !== "/" && isFile(file)) {
      const ext = extname(file);
      return c.body(readFileSync(file), 200, {
        "content-type": MIME[ext] ?? "application/octet-stream",
        "cache-control": p.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      });
    }
    // /p/… などの深いリンクはアプリ本体を返す。拡張子付きで無ければ 404
    if (extname(p) || p.startsWith("/assets/")) return c.notFound();
    return c.html(index(), 200, { "cache-control": "no-cache" });
  });
}

/** ビルド時に index.html へ埋めた版（vite.config.ts の app-version） */
export function appVersion(index: string) {
  return existsSync(index) ? (/<meta name="app-version" content="([^"]+)"/.exec(readFileSync(index, "utf8"))?.[1] ?? null) : null;
}
