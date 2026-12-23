import { fold } from "./normalize";

/** 本文の @名前。名前は各自がブラウザで入れたもの（空白の有無・全角半角の違いは区別しない） */
const plain = (name: string) => name.split("@")[0].trim();
const compact = (s: string) => fold(s).replace(/\s+/g, "");
/** 本文に書く形。空白を挟むとどこまでが名前か分からないので詰める */
export const mentionText = (name: string) => "@" + plain(name).replace(/\s+/g, "");
export const sameName = (a: string, b: string) => compact(plain(a)) === compact(plain(b));

/** ページを書いたことのある人。自動で作られたページの「Teams 会議」と、名前の無い人は除く */
export function peopleOf(pages: Iterable<{ updatedBy: string }>, me = ""): string[] {
  const out = new Map<string, string>();
  const add = (raw: string) => {
    const n = plain(raw);
    if (n && n !== "名無し" && n !== "Teams 会議") out.set(compact(n), n);
  };
  if (me) add(me);
  for (const p of pages) add(p.updatedBy);
  return [...out.values()].sort((a, b) => a.localeCompare(b, "ja"));
}

/**
 * text の中で me を呼んでいるか。「@佐藤さん」のように続けて書けるよう後ろは区切りを求めないが、
 * 「@佐藤太郎」は、佐藤太郎さんがいるなら佐藤さん宛てとはみなさない（長い名前を優先）。
 */
export function mentions(text: string, me: string, people: Iterable<string>): boolean {
  if (!/[@＠]/.test(text)) return false;
  const mine = compact(plain(me));
  if (!mine) return false;
  const longer = [...people].map(compact).filter((n) => n.length > mine.length && n.startsWith(mine));
  const t = fold(text);
  for (let at = t.indexOf("@"); at >= 0; at = t.indexOf("@", at + 1)) {
    if (/[a-z0-9._-]/.test(t[at - 1] ?? "")) continue; // メールアドレス
    // 名前の途中の空白は読み飛ばす
    const rest = t.slice(at + 1, at + 80).replace(/[ 　\t]+/g, (m, i: number) => (i === 0 ? m : ""));
    if (!rest.startsWith(mine)) continue;
    // 空白を詰める前の、名前の直後の文字
    const after = charAfter(t, at + 1, mine);
    if (/[a-z0-9]$/.test(mine) && /[a-z0-9_]/.test(after)) continue; // sato と satoshi
    if (longer.some((n) => rest.startsWith(n))) continue;
    return true;
  }
  return false;
}

function charAfter(t: string, from: number, name: string) {
  let i = from;
  for (const ch of name) {
    while (/\s/.test(t[i] ?? "")) i++;
    if (t[i] === undefined) return "";
    i += ch.length;
  }
  return t[i] ?? "";
}

/** 自分を呼んでいる行 */
export const mentionLines = (body: string, me: string, people: Iterable<string>) =>
  /[@＠]/.test(body) ? body.split("\n").filter((l) => mentions(l, me, people)) : [];
