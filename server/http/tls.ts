import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { isIP } from "node:net";
import { join } from "node:path";

/**
 * HTTPS の証明書。社内 LAN には公開ドメインが無く Let's Encrypt が使えないので、2通り用意する。
 *   1. 会社の CA が出した証明書がある → TLS_CERT / TLS_KEY でそのファイルを指す（そのまま使う）
 *   2. 無い → 初回起動時に「サクノ ローカル CA」を作り、その CA でサーバー証明書を発行する。
 *      各 PC・スマホには ca.crt を1回だけ入れてもらう（http://<サーバー>:8080/ca.crt で配る）
 *      秘密鍵が漏れても、ほかのサイトの偽物は作れないよう、証明できる名前をこのサーバーだけに絞っておく
 * 外部コマンド（openssl）も追加の依存も使わず、node:crypto と自前の DER 組み立てだけで作る。
 */

/** caLimit: ローカル CA が証明できる名前（会社の証明書か、絞る前に作った CA なら null）。outside: TLS_HOSTS のうち、CA が証明できず証明書に入れられなかった名前 */
export type TlsFiles = { key: string; cert: string; ca: string | null; hosts: string[]; notAfter: Date; generated: boolean; caLimit: string[] | null; outside: string[] };

const DAY = 86_400_000;
const SERVER_DAYS = 825; // Apple 製品が受け付ける上限
const CA_DAYS = 20 * 365;
const RENEW_BEFORE_DAYS = 30;
const LOOPBACK = ["localhost", "127.0.0.1", "::1"];
const SERVER_AUTH = "1.3.6.1.5.5.7.3.1";
const NAME_CONSTRAINTS = "2.5.29.30";
/** TLS_HOSTS が空のまま作った CA の名前に付ける印。まだ利用者に配れないので、TLS_HOSTS が書かれたら作り直してよい */
const DRAFT = "（仮）";

/** TLS_HOSTS（カンマ区切り）に書かれた名前 */
const written = (tlsHosts: string | undefined) => (tlsHosts ?? "").split(",").map(sameForm).filter(Boolean);
/** 比べられるよう、名前と IP の書き方をそろえる */
function sameForm(h: string): string {
  const v = h.trim().toLowerCase();
  return isIP(v) === 6 ? normalizeV6(v) : v;
}
/** 証明書に書ける形か。https:// や番号の付いた物を CA に書き込むと、後から直せない */
const writable = (h: string) => isIP(h) > 0 || /^(\*\.)?[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(h);

/** 証明書に入れる名前。TLS_HOSTS（カンマ区切り）＋ localhost ＋ この機械の名前と IP */
export function defaultHosts(extra: string | undefined): string[] {
  const set = new Set<string>();
  for (const h of [...written(extra), ...LOOPBACK]) set.add(h);
  const host = hostname().toLowerCase();
  if (host) set.add(host);
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (!a.internal && a.family === "IPv4") set.add(a.address);
  return [...set];
}

/**
 * dir（既定は DATA_DIR/tls）に CA とサーバー証明書をそろえて返す。
 * CA は一度作ったら使い続ける（入れ直しを避けるため）。サーバー証明書は名前が変わった時と期限 30 日前に作り直す。
 * CA が証明できない名前は、サーバー証明書に入れない（1つでも混ざると、ほかの名前で開いた時も拒否される）
 */
export function ensureLocalCerts(dir: string, tlsHosts: string | undefined, now = new Date()): TlsFiles {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = (f: string) => join(dir, f);
  const named = written(tlsHosts);
  const all = defaultHosts(tlsHosts).map(sameForm).filter(writable);

  let caKey: KeyObject | null = null;
  let caCert = "";
  let caLimit: string[] | null = null;
  if (existsSync(p("ca.key")) && existsSync(p("ca.crt"))) {
    const saved = readFileSync(p("ca.crt"), "utf8");
    const x = new X509Certificate(saved);
    caLimit = limitOf(x.raw);
    if (!(x.subject.includes(DRAFT) && named.some((h) => writable(h) && !covered(h, caLimit)))) {
      caKey = createPrivateKey(readFileSync(p("ca.key")));
      caCert = saved;
    }
  }
  if (!caKey) {
    // この機械の名前と IP は、docker では起動のたびに変わるので、TLS_HOSTS があれば入れない
    const usable = named.filter(writable);
    caLimit = [...new Set((usable.length ? [...usable, ...LOOPBACK.map(sameForm)] : all).map((h) => h.replace(/^\*\./, "")))].sort();
    const kp = generateKeyPairSync("ec", { namedCurve: "P-256" });
    caKey = kp.privateKey;
    const name = `サクノ ローカル CA${usable.length ? "" : DRAFT} (${usable[0] ?? hostname()} ${now.toISOString().slice(0, 10)})`;
    caCert = issue({ subject: name, issuer: name, publicKey: kp.publicKey, signer: caKey, ca: true, hosts: caLimit, notBefore: now, days: CA_DAYS });
    writeFileSync(p("ca.key"), caKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(p("ca.crt"), caCert);
  }

  const want = [...new Set(all.filter((h) => covered(h, caLimit)))].sort();
  const outside = named.filter((h) => !writable(h) || !covered(h, caLimit));
  if (existsSync(p("server.key")) && existsSync(p("server.crt"))) {
    const cert = readFileSync(p("server.crt"), "utf8");
    const x = new X509Certificate(cert);
    const have = sanOf(x).sort();
    const fresh = new Date(x.validTo).getTime() - now.getTime() > RENEW_BEFORE_DAYS * DAY && new Date(x.validFrom) <= now;
    if (fresh && have.join(",") === want.join(",") && x.checkIssued(new X509Certificate(caCert))) {
      return { key: readFileSync(p("server.key"), "utf8"), cert, ca: caCert, hosts: have, notAfter: new Date(x.validTo), generated: false, caLimit, outside };
    }
  }

  const kp = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const caName = new X509Certificate(caCert).subject.replace(/^CN=/, "");
  const cert = issue({ subject: all.find((h) => !isIP(h) && want.includes(h)) ?? want[0] ?? "localhost", issuer: caName, publicKey: kp.publicKey, signer: caKey, issuerPublicKey: new X509Certificate(caCert).publicKey, ca: false, hosts: want, notBefore: now, days: SERVER_DAYS });
  const key = kp.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  writeFileSync(p("server.key"), key, { mode: 0o600 });
  writeFileSync(p("server.crt"), cert);
  return { key, cert, ca: caCert, hosts: want, notAfter: new Date(new X509Certificate(cert).validTo), generated: true, caLimit, outside };
}

/** 会社の CA 等が出した証明書をそのまま使う */
export function loadCerts(certPath: string, keyPath: string): TlsFiles {
  const cert = readFileSync(certPath, "utf8");
  const x = new X509Certificate(cert);
  return { key: readFileSync(keyPath, "utf8"), cert, ca: null, hosts: sanOf(x), notAfter: new Date(x.validTo), generated: false, caLimit: null, outside: [] };
}

function sanOf(x: X509Certificate): string[] {
  return (x.subjectAltName ?? "")
    .split(/,\s*/)
    .map((s) => s.replace(/^(DNS|IP Address):/, "").toLowerCase())
    .map((s) => (isIP(s) === 6 ? normalizeV6(s) : s))
    .filter(Boolean);
}

/** この名前を CA が証明できるか。名前の制限は、書いた名前とその下（x.名前）に効く。limit が null なら制限なし */
function covered(h: string, limit: string[] | null): boolean {
  if (!limit) return true;
  const name = h.replace(/^\*\./, "");
  return limit.some((l) => name === l || (!isIP(name) && !isIP(l) && name.endsWith(`.${l}`)));
}

// ---------- X.509 証明書の組み立て（DER） ----------

type IssueOpts = { subject: string; issuer: string; publicKey: KeyObject; signer: KeyObject; issuerPublicKey?: KeyObject; ca: boolean; hosts: string[]; notBefore: Date; days: number };

function issue(o: IssueOpts): string {
  const spki = o.publicKey.export({ type: "spki", format: "der" });
  const skid = keyId(spki);
  const akid = o.issuerPublicKey ? keyId(o.issuerPublicKey.export({ type: "spki", format: "der" })) : skid;
  const serial = randomBytes(16);
  serial[0] = ((serial[0] ?? 0) & 0x7f) | 0x01; // 正の数で先頭が 0 にならないように
  const ecdsaSha256 = seq(oid("1.2.840.10045.4.3.2"));
  const notBefore = new Date(o.notBefore.getTime() - 3600_000); // 時計のずれ対策で1時間前から
  const notAfter = new Date(o.notBefore.getTime() + o.days * DAY);

  const exts = [
    ext("2.5.29.19", true, o.ca ? seq(tlv(0x01, Buffer.from([0xff])), int(Buffer.from([0]))) : seq()), // basicConstraints
    ext("2.5.29.15", true, o.ca ? bits(Buffer.from([0x86]), 1) : bits(Buffer.from([0x80]), 7)), // keyUsage
    ext("2.5.29.14", false, tlv(0x04, skid)), // subjectKeyIdentifier
    ext("2.5.29.35", false, seq(tlv(0x80, akid))), // authorityKeyIdentifier
  ];
  exts.push(ext("2.5.29.37", false, seq(oid(SERVER_AUTH)))); // extKeyUsage。CA にも付け、プログラムの署名やメールの証明には使えなくする
  if (o.ca) {
    exts.push(ext(NAME_CONSTRAINTS, true, seq(tlv(0xa0, ...o.hosts.map((h) => seq(constraint(h))))))); // nameConstraints の permittedSubtrees
  } else {
    exts.push(ext("2.5.29.17", false, seq(...o.hosts.map(san)))); // subjectAltName
  }

  const tbs = seq(
    tlv(0xa0, int(Buffer.from([2]))), // v3
    int(serial),
    ecdsaSha256,
    name(o.issuer),
    seq(time(notBefore), time(notAfter)),
    name(o.subject),
    spki,
    tlv(0xa3, seq(...exts)),
  );
  const sig = sign("sha256", tbs, o.signer); // ECDSA は DER の署名がそのまま返る
  const der = seq(tbs, ecdsaSha256, bits(sig, 0));
  return `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/.{64}/g, "$&\n").replace(/\n?$/, "\n")}-----END CERTIFICATE-----\n`;
}

const keyId = (spkiDer: Buffer) => createHash("sha1").update(spkiDer).digest().subarray(0, 20);

function tlv(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const n = body.length;
  const len = n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : n < 0x10000 ? Buffer.from([0x82, n >> 8, n & 0xff]) : Buffer.from([0x83, n >> 16, (n >> 8) & 0xff, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, body]);
}
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const int = (b: Buffer) => tlv(0x02, (b[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const bits = (b: Buffer, unused: number) => tlv(0x03, Buffer.from([unused]), b);
const name = (cn: string) => seq(tlv(0x31, seq(oid("2.5.4.3"), tlv(0x0c, Buffer.from(cn, "utf8")))));
const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), tlv(0x04, value));

function oid(s: string): Buffer {
  const [a = 0, b = 0, ...rest] = s.split(".").map(Number);
  const out = [a * 40 + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = n >>> 7; v; v >>>= 7) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}

/** 2049 年までは UTCTime、それ以降は GeneralizedTime（RFC 5280） */
function time(d: Date): Buffer {
  const iso = d.toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z"; // YYYYMMDDHHMMSSZ
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(iso.slice(2))) : tlv(0x18, Buffer.from(iso));
}

function san(h: string): Buffer {
  const v = isIP(h);
  if (v === 4) return tlv(0x87, Buffer.from(h.split(".").map(Number)));
  if (v === 6) return tlv(0x87, Buffer.from(normalizeV6(h).split(":").flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 0xff])));
  return tlv(0x82, Buffer.from(h, "ascii"));
}

/** 証明できる名前の制限の1つ分。IP アドレスは、1台だけを指すマスクを後ろに付ける */
function constraint(h: string): Buffer {
  const address = isIP(h) ? san(h).subarray(2) : null;
  return address ? tlv(0x87, address, Buffer.alloc(address.length, 0xff)) : san(h);
}

/** CA 証明書に書かれた、証明できる名前（permittedSubtrees）を読む。制限の無い CA なら null */
function limitOf(der: Buffer): string[] | null {
  const id = oid(NAME_CONSTRAINTS);
  const at = der.indexOf(id);
  if (at < 0) return null;
  // SEQUENCE { OID, critical, OCTET STRING { SEQUENCE { [0] { SEQUENCE { 名前 }, … } } } }
  const parts = children(der.subarray(at + id.length));
  const value = parts.find((p) => p.tag === 0x04);
  const permitted = value && children(children(value.body)[0]?.body ?? Buffer.alloc(0)).find((p) => p.tag === 0xa0);
  return children(permitted?.body ?? Buffer.alloc(0)).flatMap((tree) => {
    const n = children(tree.body)[0];
    if (n?.tag === 0x82) return [n.body.toString("ascii")];
    if (n?.tag !== 0x87) return [];
    const ip = n.body.subarray(0, n.body.length / 2);
    return [ip.length === 4 ? ip.join(".") : Array.from({ length: 8 }, (_, i) => ip.readUInt16BE(i * 2).toString(16)).join(":")];
  });
}

/** 並んでいる DER の値を1段だけ分ける */
function children(b: Buffer): { tag: number; body: Buffer }[] {
  const out: { tag: number; body: Buffer }[] = [];
  for (let i = 0; i + 1 < b.length; ) {
    const first = b.readUInt8(i + 1);
    const more = first > 0x80 ? first & 0x7f : 0;
    const start = i + 2 + more;
    if (start > b.length || more > 4) break;
    const end = start + (more ? b.readUIntBE(i + 2, more) : first);
    out.push({ tag: b.readUInt8(i), body: b.subarray(start, end) });
    i = end;
  }
  return out;
}

/** IPv6 を省略なしの8区切りに（証明書の比較用。Node は "0:0:...:1" 形式で返す） */
function normalizeV6(h: string): string {
  const [head, tail] = h.split("::") as [string, string | undefined];
  const a = head ? head.split(":") : [];
  const b = tail !== undefined && tail ? tail.split(":") : [];
  const mid = tail === undefined ? [] : Array(8 - a.length - b.length).fill("0");
  return [...a, ...mid, ...b].map((g) => parseInt(g || "0", 16).toString(16)).join(":");
}
