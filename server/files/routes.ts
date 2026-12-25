import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { Db } from "../db.ts";
import { MIME } from "../http/mime.ts";
import { type App, decoded, who } from "../http/user.ts";
import { removeFile } from "./remove.ts";

export const MAX_FILE = 100 * 1024 * 1024;
const FILE_NAME = /^[0-9a-f]{32}(\.[a-z0-9]{1,8})?$/;
const SAFE_EXT = /^\.[a-z0-9]{1,8}$/;

/** 添付の保存・配信・削除 */
export function fileRoutes(app: App, db: Db, dataDir: string) {
  const filesDir = join(dataDir, "files");
  mkdirSync(filesDir, { recursive: true });

  // このページ（履歴も含む）で使っている添付
  app.get("/api/pages/:id/files", (c) => c.json(db.pageFiles(c.req.param("id"))));

  // 添付: 中身の sha256 がファイル名。同じ画像は何度貼っても1つ
  app.post("/api/files", async (c) => {
    const buf = Buffer.from(await c.req.arrayBuffer());
    if (!buf.length || buf.length > MAX_FILE) return c.json({ error: "size" }, 413);
    let ext = extname(decoded(c.req.header("x-filename")).trim()).toLowerCase();
    if (!SAFE_EXT.test(ext)) ext = "";
    const name = createHash("sha256").update(buf).digest("hex").slice(0, 32) + ext;
    const path = join(filesDir, name);
    if (!existsSync(path)) {
      // ディスクがいっぱいで途中までしか書けなかった物が、次から「保存済み」に見えないよう、書き終えてから名前を付ける
      const tmp = join(dataDir, `upload-${name}.tmp`);
      try {
        writeFileSync(tmp, buf);
        renameSync(tmp, path);
      } catch (e) {
        rmSync(tmp, { force: true });
        throw e;
      }
    }
    db.addFile(name, buf.length);
    console.info(`[files] ${who(c)} が添付 ${name} を保存（${Math.ceil(buf.length / 1024)} KB）`);
    return c.json({ url: `/f/${name}` });
  });

  // 間違えて貼った物を消すため。使っているページが残っていても消す（画面で確かめてから呼ぶ）
  app.delete("/api/files/:name", (c) => {
    const name = c.req.param("name");
    if (!FILE_NAME.test(name) || !existsSync(join(filesDir, name))) return c.json({ error: "not found" }, 404);
    removeFile(db, dataDir, name);
    console.info(`[files] ${who(c)} が添付 ${name} を完全に削除`);
    return c.body(null, 204);
  });

  app.get("/f/:name", (c) => {
    const name = c.req.param("name");
    if (!FILE_NAME.test(name)) return c.notFound();
    const path = join(filesDir, name);
    if (!existsSync(path)) return c.notFound();
    const ext = extname(name);
    const type = MIME[ext] ?? "application/octet-stream";
    // 画面の中で開く PDF（?view=1）。スクリプトは PDF ビューアの中で動くだけで、このサイトには触れない。
    // 別の URL にするのは、ダウンロード用の返事を長くキャッシュしている端末でも開けるようにするため
    const view = ext === ".pdf" && c.req.query("view") === "1";
    const attachment = `attachment${downloadName(c.req.query("name"), ext)}`;
    return c.body(readFileSync(path), 200, {
      "content-type": type,
      "cache-control": "private, max-age=31536000, immutable",
      vary: "Cookie", // ログアウトした後に、ブラウザの控えから開けないようにする
      "x-content-type-options": "nosniff",
      // 画像以外はその場で開かずダウンロードさせる（HTML などを貼られても実行させない）
      ...(view ? { "content-disposition": "inline" } : type.startsWith("image/") && ext !== ".svg" ? {} : { "content-disposition": attachment, "content-security-policy": "sandbox" }),
    });
  });
}

/** 保存する時のファイル名。拡張子は必ず添付のものにする（別の種類のファイルに見せかけられないように） */
function downloadName(raw: string | undefined, ext: string) {
  let name = (raw ?? "").replace(/[\p{Cc}\p{Cf}\p{Cs}\\/:*?"<>|]/gu, "_").trim();
  if (ext && name.toLowerCase().endsWith(ext)) name = name.slice(0, -ext.length);
  name = [...name].slice(0, 100).join("").replace(/^[.\s]+|[.\s]+$/g, "");
  if (!name) return "";
  return `; filename*=UTF-8''${encodeURIComponent(name + ext).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}
