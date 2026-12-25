import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

/** パスワードの控え方。「scrypt$N$r$p$塩$ハッシュ」の形で、後から強さを変えても前の控えを確かめられる */
const COST = { N: 2 ** 15, r: 8, p: 3 };
const SIZE = 32;

const derive = (password: string, salt: Buffer, cost: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => {
    // 端末によって違う文字の持ち方（全角の合成など）をそろえてから計算する
    scrypt(password.normalize("NFKC"), salt, SIZE, { ...cost, maxmem: 128 * 1024 * 1024 }, (e, key) => (e ? reject(e) : resolve(key)));
  });

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64"), key.toString("base64")].join("$");
}

/** saved が無い（アカウントが無い）時も同じだけ計算し、返事の速さからメールアドレスの有無が分からないようにする */
export async function checkPassword(password: string, saved: string | null): Promise<boolean> {
  const [kind, N, r, p, salt, hash] = (saved ?? "").split("$");
  if (kind !== "scrypt" || !salt || !hash) {
    await derive(password, Buffer.alloc(16), COST);
    return false;
  }
  const want = Buffer.from(hash, "base64");
  const got = await derive(password, Buffer.from(salt, "base64"), { N: Number(N), r: Number(r), p: Number(p) });
  return want.length === got.length && timingSafeEqual(want, got);
}
