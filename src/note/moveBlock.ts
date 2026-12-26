import { type Item, readItem, recountMoved, shiftLine } from "./listEdit";

/**
 * 行や段落をつまんで、離れた所へ動かす。行は 0 始まり。
 * 表・コード・引用・トグルは丸ごと、箇条書きは下の項目ごと、普通の文は1行ずつ動く。見出しの節は moveSection.ts が動かす
 */
export type Block = {
  from: number;
  to: number;
  /** solid は、途中で切ると壊れる物（表・コード・引用・トグルなど） */
  kind: "stamp" | "heading" | "item" | "text" | "solid";
  /** 箇条書きの字下げ。ほかは 0 */
  indent: number;
  /** すぐ外側の箇条書きの項目 */
  parent: Block | null;
  /** 中にいるトグル（無ければ本文の全体） */
  wall: Wall;
};
/** 動かす先を区切る範囲。from〜to はその中の行 */
type Wall = { from: number; to: number; toggle: boolean };

const findLast = (list: Block[], ok: (b: Block) => boolean) => list.filter(ok).at(-1);
const blank = (l: string | undefined) => !l?.trim();
const indentOf = (l: string) => l.length - l.trimStart().length;
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const RULE = /^\s*\|?[\s:|-]*-[\s:|-]*$/;

/** 開いた時と同じ記号で閉じる行。無ければ終わりまで */
function fenceEnd(lines: string[], line: number, to: number): number | null {
  const [, mark = "", rest = ""] = /^\s*(`{3,}|~{3,})(.*)$/.exec(lines[line] ?? "") ?? [];
  if (!mark || (mark[0] === "`" && rest.includes("`"))) return null;
  for (let i = line + 1; i <= to; i++) {
    const t = (lines[i] ?? "").trim();
    if (t.length >= mark.length && t === (mark[0] ?? "").repeat(t.length)) return i;
  }
  return to;
}

function toggleEnd(lines: string[], line: number, to: number): number | null {
  if (!/^\s*<details\b/i.test(lines[line] ?? "")) return null;
  let depth = 0;
  for (let i = line; i <= to; i++) {
    const code = i > line ? fenceEnd(lines, i, to) : null;
    if (code !== null) {
      i = code;
      continue;
    }
    const l = lines[i] ?? "";
    depth += (l.match(/<details\b/gi)?.length ?? 0) - (l.match(/<\/details>/gi)?.length ?? 0);
    if (depth <= 0) return i;
  }
  return null;
}

/** start（先頭のメタデータの次の行）からの、動かせる物の一覧。上から順で、入れ子の物は外側の後に続く */
export function blocksOf(lines: string[], start = 0): Block[] {
  const out: Block[] = [];
  const scan = (wall: Wall) => {
    const add = (from: number, to: number, kind: Block["kind"]) => out.push({ from, to, kind, indent: 0, parent: null, wall });
    for (let i = wall.from; i <= wall.to; i++) {
      const l = lines[i] ?? "";
      if (blank(l)) continue;
      if (i === start && STAMP.test(l)) {
        add(i, i, "stamp");
        continue;
      }
      const code = fenceEnd(lines, i, wall.to);
      if (code !== null) {
        add(i, code, "solid");
        i = code;
        continue;
      }
      const toggle = toggleEnd(lines, i, wall.to);
      if (toggle !== null) {
        add(i, toggle, "solid");
        const head = /<summary/i.test(l) || !/^\s*<summary/i.test(lines[i + 1] ?? "") ? i : i + 1;
        if (toggle > head + 1) scan({ from: head + 1, to: toggle - 1, toggle: true });
        i = toggle;
        continue;
      }
      if (/^#{1,6}\s/.test(l)) {
        // トグルの中の見出しは、節ではなく1行として動かす
        add(i, i, wall.toggle ? "text" : "heading");
        continue;
      }
      const item = readItem(l);
      if (item) {
        i = items(i, item, wall, null);
        continue;
      }
      let end = i;
      const next = lines[i + 1] ?? "";
      if (/^\s*>/.test(l)) while (end < wall.to && /^\s*>/.test(lines[end + 1] ?? "")) end++;
      else if (l.includes("|") && next.includes("-") && i < wall.to && RULE.test(next)) while (end < wall.to && !blank(lines[end + 1])) end++;
      else if (/^\[\^[^\]]+\]:/.test(l)) while (end < wall.to && /^\s+\S/.test(lines[end + 1] ?? "")) end++;
      else if (i < wall.to && /^(?:=+|-+)\s*$/.test(next)) end++;
      const solid = end > i || /^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(l);
      add(i, end, solid ? "solid" : "text");
      i = end;
    }
  };
  /** line の項目と、その下の項目を足す。戻り値は項目の最後の行 */
  const items = (line: number, item: Item, wall: Wall, parent: Block | null): number => {
    let end = line;
    for (let i = line + 1; i <= wall.to; i++) {
      const l = lines[i] ?? "";
      if (blank(l)) continue;
      if (indentOf(l) <= item.indent) break;
      end = i;
    }
    const own: Block = { from: line, to: end, kind: "item", indent: item.indent, parent, wall };
    out.push(own);
    for (let i = line + 1; i <= end; i++) {
      const code = fenceEnd(lines, i, end);
      const child = code === null ? readItem(lines[i] ?? "") : null;
      i = code ?? (child ? items(i, child, wall, own) : i);
    }
    return end;
  };
  scan({ from: start, to: lines.length - 1, toggle: false });
  return out;
}

/** line にある、一番内側の物 */
export const blockAt = (blocks: Block[], line: number) => findLast(blocks, (b) => b.from <= line && line <= b.to) ?? null;

/** 落とせる場所。before 行目の前。indents は箇条書きの項目を置ける深さと、その深さの項目がある行（浅い順） */
export type Spot = { before: number; indents: { indent: number; like: number }[] };

export function spotsFor(blocks: Block[], b: Block): Spot[] {
  const inside = (x: Block) => x.from >= b.from && x.to <= b.to;
  const others = blocks.filter((x) => !inside(x));
  const out: Spot[] = [];
  const add = (before: number, wall: Wall, next: Block | null) => {
    if (out.some((s) => s.before === before)) return;
    if (b.kind !== "item") return void out.push({ before, indents: [] });
    // 前の項目と、それを囲む項目の深さから選べる。ただし、次の項目より浅くすると、次の項目の親が変わってしまう
    const low = next?.kind === "item" ? next.indent : 0;
    const indents = next?.kind === "item" ? [{ indent: low, like: next.from }] : [];
    const near = findLast(others, (x) => x.wall === wall && x.from < before);
    for (let x = near?.kind === "item" ? near : null; x; x = x.parent) if (x.indent >= low && !indents.some((o) => o.indent === x?.indent)) indents.push({ indent: x.indent, like: x.from });
    out.push({ before, indents: indents.length ? indents.sort((p, q) => p.indent - q.indent) : [{ indent: 0, like: before }] });
  };
  const walls = new Set(others.map((x) => x.wall));
  for (const x of others) if (x.kind !== "stamp" && (b.kind === "item" || !x.parent)) add(x.from, x.wall, x);
  for (const wall of walls) {
    const last = findLast(others, (x) => x.wall === wall);
    if (last && wall.from <= last.from) add(Math.max(last.to, b.wall === wall ? b.to : 0) + 1, wall, null);
  }
  return out.sort((p, q) => p.before - q.before);
}

/** from 行目から to 行目の手前までを、lines に置き換える */
export type Edit = { from: number; to: number; lines: string[] };
export type Moved = { edits: Edit[]; /** 番号を振り直した後の全部の行 */ next: string[]; /** 動かした物の新しい先頭の行 */ at: number };

/** a と b の間に要る空行の数。詰めて並べると、文が表や引用の続きとして読まれてしまう所だけ空ける */
function gapOf(a: Block["kind"], b: Block["kind"], now: number) {
  if (a === "heading" || a === "stamp" || b === "heading") return now;
  return a === "solid" || b === "solid" || (a === "item" && b === "text") ? Math.max(1, now) : now;
}

/** b を spot へ動かす。動かないなら null */
export function moveBlock(lines: string[], blocks: Block[], b: Block, before: number, indent = b.indent): Moved | null {
  const own = lines.slice(b.from, b.to + 1).map((l) => shiftLine(l, indent - b.indent));
  const gapBefore = (line: number, wall: Wall) => {
    let n = 0;
    while (line - 1 - n >= wall.from && blank(lines[line - 1 - n])) n++;
    return n;
  };
  const gapAfter = (line: number, wall: Wall) => {
    let n = 0;
    while (line + n <= wall.to && blank(lines[line + n])) n++;
    return n;
  };
  /** 行のある物の種類。壁（トグルの端・本文の端）なら null */
  const kindAt = (line: number, wall: Wall) => (line < wall.from || line > wall.to ? null : (findLast(blocks, (x) => x.wall === wall && x.from <= line && line <= x.to)?.kind ?? null));

  const upper = gapBefore(b.from, b.wall);
  const lower = gapAfter(b.to + 1, b.wall);
  if (before >= b.from - upper && before <= b.to + 1 + lower) {
    if (indent === b.indent) return null;
    const next = [...lines.slice(0, b.from), ...own, ...lines.slice(b.to + 1)];
    return { edits: [{ from: b.from, to: b.to + 1, lines: own }], next: recountMoved(lines, next, b.from, b.from, (l) => l), at: b.from };
  }

  const target = blocks.find((x) => x.from === before)?.wall ?? findLast(blocks, (x) => x.to < before && x.wall.to + 1 >= before && x.wall.from < before)?.wall ?? b.wall;
  const gaps = (n: number) => Array.from({ length: n }, () => "");

  // 抜いた跡
  const [p, n] = [kindAt(b.from - upper - 1, b.wall), kindAt(b.to + lower + 1, b.wall)];
  const least = (g: number, wall: Wall) => (wall.toggle ? Math.max(1, g) : g);
  const left = p && n ? gapOf(p, n, p === "item" && n === "item" ? Math.min(upper, lower) : Math.max(upper, lower)) : p ? least(lower, b.wall) : least(upper, b.wall);
  const cut: Edit = { from: b.from - upper, to: b.to + 1 + lower, lines: gaps(left) };

  // 入れる所
  const space = gapBefore(before, target);
  const tail = gapAfter(before, target); // 終わりに置く時だけ、後ろに空行がある
  const [a, z] = [kindAt(before - space - 1, target), kindAt(before + tail, target)];
  // 詰めて書いてあった文は、終わりや先頭に置いても詰める
  const tight = (!!p && !upper) || (!!n && !lower) ? 0 : 1;
  const both = a === "item" && b.kind === "item";
  const above = a ? gapOf(a, b.kind, both && z !== "item" ? 0 : z ? space : both ? 0 : tight) : least(space, target);
  const splits = a === "item" && z === "item" && b.kind !== "item"; // 箇条書きを2つに分ける
  const below = z ? gapOf(b.kind, z, splits ? Math.max(1, space) : b.kind === "item" && z === "item" && a !== "item" ? 0 : a ? space : tight) : least(tail, target);
  const put: Edit = { from: before - space, to: before + tail, lines: [...gaps(above), ...own, ...gaps(below)] };

  const down = before > b.from;
  const edits = down ? [cut, put] : [put, cut];
  const next: string[] = [];
  let at = 0;
  for (const e of edits) {
    next.push(...lines.slice(at, e.from), ...e.lines);
    at = e.to;
  }
  next.push(...lines.slice(at));
  const grew = (e: Edit) => e.lines.length - (e.to - e.from);
  const start = put.from + above + (down ? grew(cut) : 0);
  const map = (l: number) => l + edits.reduce((sum, e) => sum + (e.to <= l ? grew(e) : 0), 0);
  return { edits, next: b.kind === "item" ? recountMoved(lines, next, b.from, start, map) : next, at: start };
}
