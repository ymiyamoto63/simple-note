import { byText } from "../../shared/collate";
import { fold } from "./normalize";

/** 本文の @名前。名前は各自がブラウザで入れたもの（空白の有無・全角半角の違いは区別しない） */
const plain = (name: string) => name.replace(/@[\s\S]*/, "").trim();
export const nameOnly = plain;
const compact = (s: string) => fold(s).replace(/\s+/g, "");
/** 本文に書く形。空白を挟むとどこまでが名前か分からないので詰める */
export const mentionText = (name: string) => "@" + plain(name).replace(/\s+/g, "");
export const sameName = (a: string, b: string) => compact(plain(a)) === compact(plain(b));

/** 「佐藤」で始まる名前の人が1人だけなら、その名前（佐藤太郎）。同じ名前の人がいるか、決められなければそのまま */
export function fullName(name: string, people: Iterable<string>): string {
  const key = compact(plain(name));
  const all = [...people];
  const same = all.find((p) => compact(plain(p)) === key);
  const [only, more] = key ? all.filter((p) => compact(plain(p)).startsWith(key)) : [];
  return same ?? (only !== undefined && more === undefined ? only : name);
}

/** ページを書いたことのある人。自動で作られたページの「Teams 会議」と、名前の無い人は除く */
export function peopleOf(pages: Iterable<{ updatedBy: string }>, me = ""): string[] {
  const out = new Map<string, string>();
  const add = (raw: string) => {
    const n = plain(raw);
    if (n && n !== "名無し" && n !== "Teams 会議") out.set(compact(n), n);
  };
  if (me) add(me);
  for (const p of pages) add(p.updatedBy);
  return [...out.values()].sort(byText);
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

/** @ の後ろの、まだこのアプリを使っていない人の名前（漢字・カタカナ・英字の続き）。「@田中さんが確認」は「田中」 */
const UNKNOWN = /^(?:[\p{sc=Han}\p{sc=Katakana}ー々]+|[A-Za-z][\w.-]*)/u;

/**
 * 1行を渡すと、その行の担当者の名前を返す関数を作る。@名前 と、末尾の「（名前）」（tail に渡す）を見る。
 * @名前 の読み方は mentions と同じ。全ページのやることを一度に分けるので、名前の下ごしらえは先に済ませる
 */
export function ownerFinder(people: Iterable<string>) {
  const known = [...people].map((name) => ({ name, key: compact(plain(name)) })).sort((a, b) => b.key.length - a.key.length);
  const byKey = new Map(known.map((k) => [k.key, k.name]));
  return (raw: string, tail?: { name: string; trusted: boolean }): string[] => {
    const out = new Map<string, string>();
    const add = (name: string) => out.set(compact(name), byKey.get(compact(name)) ?? name);
    // 「（確認）」のような注釈を人とみなさないよう、知らない名前は確かな時だけ
    if (tail && (byKey.has(compact(plain(tail.name))) || tail.trusted)) add(plain(tail.name));
    for (const m of raw.matchAll(/(?<![\w.-])[@＠]/g)) {
      const after = raw.slice(m.index + 1, m.index + 80);
      const t = fold(after);
      const rest = t.replace(/[ 　\t]+/g, (s, i: number) => (i === 0 ? s : ""));
      const hit = known.find((k) => k.key && rest.startsWith(k.key) && !(/[a-z0-9]$/.test(k.key) && /[a-z0-9_]/.test(charAfter(t, 0, k.key))));
      const name = hit?.name ?? UNKNOWN.exec(after)?.[0].replace(/(?<=.)[様君氏殿]$/, "");
      if (name) add(name);
    }
    return [...out.values()];
  };
}
