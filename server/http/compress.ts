import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import type { MiddlewareHandler } from "hono";

/**
 * 文字の応答（画面の部品と API）を圧縮して送る。VPN など細い回線からの最初の表示が速くなる。
 * 画面の部品は中身が変わらない（名前にハッシュが入っている）ので、一度しっかり縮めたものを覚えておく。
 * API は毎回違うので、軽い圧縮だけにする。圧縮は別スレッドで進み、ほかの人の返事を待たせない。
 */
const TEXT = /^(?:text\/|application\/(?:json|manifest\+json))/;
/** これより短い応答は、縮めても1回の送信に収まる量が変わらない */
const MIN = 1400;
const br = promisify(brotliCompress);
const gz = promisify(gzip);

const accepts = (header: string, name: string) => new RegExp(`(?:^|,)\\s*${name}\\s*(?:;\\s*q=(?!0(?:\\.0*)?\\s*(?:,|$))[\\d.]+\\s*)?(?:,|$)`, "i").test(header);

export const acceptsGzip = (header: string | undefined) => accepts(header ?? "", "gzip");

export function compress(): MiddlewareHandler {
  const kept = new Map<string, Promise<Buffer>>();
  return async (c, next) => {
    await next();
    const res = c.res;
    const asset = c.req.path.startsWith("/assets/");
    if (c.req.method !== "GET" || res.status !== 200 || !res.body || res.headers.has("content-encoding")) return;
    // 添付は中身が大きく、画面の部品と違って覚えておけないので、そのまま送る
    if (c.req.path.startsWith("/f/") || !TEXT.test(res.headers.get("content-type") ?? "")) return;
    const accept = c.req.header("accept-encoding") ?? "";
    // ブラウザが br を受け付けるのは https の時だけ
    const how = asset && accepts(accept, "br") ? "br" : accepts(accept, "gzip") ? "gzip" : null;
    const headers = new Headers(res.headers);
    headers.append("vary", "Accept-Encoding");
    const body = Buffer.from(await res.arrayBuffer());
    if (!how || body.length < MIN) {
      c.res = undefined;
      c.res = new Response(body, { status: 200, headers });
      return;
    }
    const key = `${how}:${c.req.path}`;
    let small = kept.get(key);
    if (!small) {
      small = how === "br" ? br(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } }) : gz(body, { level: asset ? 9 : 1 });
      if (asset) kept.set(key, small);
    }
    headers.set("content-encoding", how);
    headers.delete("content-length");
    c.res = undefined;
    c.res = new Response(new Uint8Array(await small), { status: 200, headers });
  };
}
