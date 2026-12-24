import { uploadFile as save } from "../../store";

const MAX_EDGE = 2000;
const MAX_BYTES = 100 * 1024 * 1024;

/** 画像は長辺2000pxの WebP に縮小する。GIF（動き）と SVG はそのまま */
async function shrink(file: File): Promise<Blob> {
  if (!/^image\/(png|jpeg|webp|bmp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file; // 縮められない環境では、そのまま送る
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const out = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
    return out.size < file.size || scale < 1 ? out : file;
  } catch {
    return file;
  }
}

/** 添付をサーバーに保存し、本文に書く URL（/f/…）を返す */
export async function uploadFile(file: File): Promise<{ url: string; name: string }> {
  if (file.size > MAX_BYTES) throw new Error("100MBまでです。大きなファイルは共有ドライブのリンクを貼ってください");
  const blob = await shrink(file);
  let name = file.name || "image";
  if (blob !== file && blob.type === "image/webp") name = name.replace(/\.[^.]+$/, "") + ".webp";
  if (!/\.[A-Za-z0-9]{1,10}$/.test(name)) name += "." + (blob.type.split("/")[1] || "bin");
  const { url } = await save(blob, name);
  return { url, name };
}
