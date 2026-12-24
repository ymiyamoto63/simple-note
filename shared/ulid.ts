/** ページの ID（ULID）。前の10文字が作った時刻、後ろの16文字が乱数で、並べると作った順になる */
const CHARS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function ulid(now = Date.now()): string {
  let time = "";
  for (let i = 0, t = now; i < 10; i++, t = Math.floor(t / 32)) time = CHARS.charAt(t % 32) + time;
  // 256 は 32 で割り切れるので、余りを取っても偏らない
  return time + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => CHARS.charAt(b % 32)).join("");
}
