import { endsInFence } from "../../shared/fence";
import { readOkf } from "../../shared/okf";
import { headingsOf } from "./headings";
import { readItem } from "./listEdit";
import { isBlankNote } from "./newNote";
import { stripMarks } from "./plain";

/** 本文から抜き出す所。from〜to を before + リンク + after に置き換え、title と body で新しいページを作る */
export type TakeOut = { from: number; to: number; before: string; title: string; body: string; /** 一緒に移る見出し */ headings: string[] };

const LONG = 40;
const indentOf = (l: string) => l.length - l.trimStart().length;
const tags = (s: string, re: RegExp) => s.match(re)?.length ?? 0;
/** 題名にする文字。1行に収まる長さなら全部、長ければ途中まで */
const titleOf = (line: string) => stripMarks(line).replace(/\s+/g, " ");
const short = (t: string) => (t.length > LONG ? `${t.slice(0, LONG)}…` : t);

/** pos のある見出しの節。見出しの下でなければ null */
export function sectionAt(body: string, pos: number): { from: number; to: number } | null {
  const line = body.slice(0, pos).split("\n").length;
  const all = headingsOf(body, 6);
  const h = all.filter((x) => x.line <= line).at(-1);
  if (!h) return null;
  const next = all.find((x) => x.line > h.line && x.level <= h.level);
  const lines = body.split("\n");
  const at = (n: number) => lines.slice(0, n - 1).reduce((sum, l) => sum + l.length + 1, 0);
  return { from: at(h.line), to: next ? at(next.line) - 1 : body.length };
}

/**
 * 選んだ所を新しいページにする。1行の中の一部ならその言葉を題名に、何行かなら行ごと移して最初の行を題名にする。
 * 空か、コードブロックやトグルを途中で切る時は null
 */
export function takeOut(body: string, from: number, to: number): TakeOut | null {
  const start = readOkf(body)?.end ?? 0;
  from = Math.max(from, start);
  if (to <= from) return null;
  const picked = body.slice(from, to);
  let lineFrom = Math.max(start, body.lastIndexOf("\n", from - 1) + 1);
  const lineEnd = (at: number) => (body.indexOf("\n", at) < 0 ? body.length : body.indexOf("\n", at));
  let lineTo = lineEnd(body[to - 1] === "\n" ? to - 1 : to);

  // 1行の中の言葉
  if (!picked.trim().includes("\n") && picked.trim() !== body.slice(lineFrom, lineTo).trim().replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")) {
    const word = picked.trim();
    if (!word || endsInFence(body.slice(0, lineFrom))) return null;
    const at = from + picked.indexOf(word);
    const heading = /^#{1,6}\s/.test(word);
    if (!heading) return { from: at, to: at + word.length, before: "", title: titleOf(word), body: "", headings: [] };
  }

  // 作成日時の行は、元のページに残す
  const first = body.slice(lineFrom, lineEnd(lineFrom));
  if (lineFrom === start && first.trim() && isBlankNote(first)) lineFrom = Math.min(lineEnd(lineFrom) + 1, lineTo);
  const all = body.slice(lineFrom, lineTo);
  const text = all.trim();
  if (!text) return null;
  lineFrom += all.length - all.replace(/^(?:[^\S\n]*\n)+/, "").length;
  lineTo = lineFrom + body.slice(lineFrom, lineTo).trimEnd().length;
  const block = body.slice(lineFrom, lineTo);
  if (endsInFence(body.slice(0, lineFrom)) || endsInFence(`${body.slice(0, lineTo)}\n`) || tags(block, /<details\b/gi) !== tags(block, /<\/details>/gi)) return null;

  const [head = "", ...rest] = block.split("\n");
  const done = (before: string, title: string, inner: string) => ({ from: lineFrom, to: lineTo, before, title: short(title) || "無題", body: inner && `${inner.trim()}\n`, headings: headingsOf(block, 6).map((h) => h.text) });
  const heading = /^#{1,6}\s+(.+?)(?:\s+#+)?\s*$/.exec(head)?.[1];
  if (heading) return done("", titleOf(heading), rest.join("\n"));
  // 1つの項目とその下。記号は元の場所に残す
  const item = readItem(head);
  if (item && rest.every((l) => !l.trim() || indentOf(l) > item.indent)) {
    const title = titleOf(head.slice(item.head));
    const depth = Math.min(...rest.filter((l) => l.trim()).map(indentOf));
    const inner = rest.map((l) => l.slice(depth)).join("\n");
    return done(head.slice(0, item.head), title, title.length > LONG ? `${head.slice(item.head)}\n\n${inner}` : inner);
  }
  const plain = titleOf(item ? head.slice(item.head) : head.replace(/^\s*(?:>\s*)*/, ""));
  return done("", plain, rest.length || plain.length > LONG ? block : "");
}
