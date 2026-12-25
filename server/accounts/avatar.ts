import { createHash } from "node:crypto";
import type { Db } from "../db.ts";
import type { App } from "../http/user.ts";

/** 画面が 256px 四方に縮めてから送るので、これを超えることはまず無い */
const MAX_BYTES = 300 * 1024;

/** 中身の先頭で画像の種類を決める。届いた content-type は信じない（SVG や HTML を画像として配らないため） */
function imageType(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** 上限を超えたら、残りを受け取らずに null */
async function readUpTo(body: ReadableStream<Uint8Array> | null, max: number): Promise<Buffer<ArrayBuffer> | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of body ?? []) {
    size += part.length;
    if (size > max) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** プロファイル画像。付け替えられるのは本人だけで、ログインした全員に見える */
export function avatarRoutes(app: App, db: Db) {
  const me = (id: string) => db.members().find((m) => m.id === id) ?? null;

  app.put("/api/me/avatar", async (c) => {
    const data = await readUpTo(c.req.raw.body, MAX_BYTES);
    if (!data) return c.json({ error: "画像が大きすぎます" }, 413);
    const type = imageType(data);
    if (!type) return c.json({ error: "PNG・JPEG・WebP の画像を選んでください" }, 400);
    const { id } = c.get("user");
    db.setAvatar(id, { type, data, hash: createHash("sha256").update(data).digest("hex").slice(0, 16) });
    return c.json(me(id));
  });
  app.delete("/api/me/avatar", (c) => {
    const { id } = c.get("user");
    db.setAvatar(id, null);
    return c.json(me(id));
  });
  app.get("/api/avatars/:id", (c) => {
    const a = db.avatar(c.req.param("id"));
    if (!a) return c.json({ error: "not found" }, 404);
    // 印が今の画像と合う時だけ、ブラウザに長く控えさせる
    const fresh = c.req.query("v") === a.hash;
    return c.body(a.data, 200, { "content-type": a.type, "x-content-type-options": "nosniff", "cache-control": fresh ? "private, max-age=31536000, immutable" : "private, no-cache" });
  });
}
