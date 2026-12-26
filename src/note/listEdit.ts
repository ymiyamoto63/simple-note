/** 箇条書き・番号リストの字下げ、番号の振り直し、貼り付け。行は 0 始まり */

const ITEM = /^(\s*)([-*+]|(\d{1,9})([.)]))(\s+|$)(?:\[[ xX]\](?:\s+|$))?/;

export type Item = {
  indent: number;
  /** 番号の項目なら番号と、その後ろの記号（. か )） */
  num: number | null;
  delim: string;
  /** 記号の後ろの文字の位置。子の項目と続きの行は、ここまで字下げする */
  body: number;
  /** チェックの [ ] まで含めた、行頭の記号の長さ */
  head: number;
};

export function readItem(line: string): Item | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  const [all, lead = "", mark = "", num, delim = "", gap = ""] = m;
  // 記号の後ろの空白が5つ以上ある時は、1つ目の後ろからが中身（Markdown の決まり）
  const space = gap.length >= 1 && gap.length <= 4 ? gap.length : 1;
  return { indent: lead.length, num: num === undefined ? null : Number(num), delim, body: lead.length + mark.length + space, head: all.length };
}

const indentOf = (l: string) => l.length - l.trimStart().length;
const blank = (l: string | undefined) => !l?.trim();

/** first の項目の終わりの行（下の項目と、字下げした続きの行を含む） */
function endOf(lines: string[], line: number, indent: number) {
  let end = line;
  for (let i = line + 1; i < lines.length; i++) {
    const l = lines[i] ?? "";
    if (blank(l)) continue;
    if (indentOf(l) <= indent) break;
    end = i;
  }
  return end;
}

/** 番号の項目と同じ並びにある、番号の項目の行 */
function sequence(lines: string[], line: number): number[] {
  const me = readItem(lines[line] ?? "");
  if (!me || me.num === null) return [];
  const out = [line];
  for (const dir of [-1, 1]) {
    for (let i = line + dir; i >= 0 && i < lines.length; i += dir) {
      const l = lines[i] ?? "";
      if (blank(l) || indentOf(l) > me.indent) continue;
      const it = readItem(l);
      if (!it || it.indent !== me.indent || it.num === null || it.delim !== me.delim) break;
      if (dir < 0) out.unshift(i);
      else out.push(i);
    }
  }
  return out;
}

const numberAt = (lines: string[], line: number) => readItem(lines[line] ?? "")?.num ?? 0;
/** 1, 2, 3 と続いているか。全部を 1. で書くような、わざと続けていない並びには手を出さない */
const inOrder = (lines: string[], seq: number[]) => seq.every((l, i) => numberAt(lines, l) === numberAt(lines, seq[0] ?? 0) + i);

/** line のある並びを start から振り直す。けたが変わったら、下の行の字下げも合わせる */
function renumber(lines: string[], line: number, start?: number): string[] {
  const seq = sequence(lines, line);
  const first = start ?? numberAt(lines, seq[0] ?? 0);
  const out = [...lines];
  seq.forEach((at, i) => {
    const l = lines[at] ?? "";
    const it = readItem(l);
    if (!it) return;
    const next = String(first + i);
    if (it.num === first + i) return;
    const old = /\d+/.exec(l)?.[0] ?? "";
    out[at] = l.replace(/\d+/, next);
    const wider = next.length - old.length;
    if (wider) for (let j = at + 1, end = endOf(lines, at, it.indent); j <= end; j++) out[j] = shiftLine(lines[j] ?? "", wider);
  });
  return out;
}

export const shiftLine = (l: string, by: number) => (blank(l) ? l : by > 0 ? " ".repeat(by) + l : l.slice(Math.min(-by, indentOf(l))));

/**
 * first〜last の項目を、下の項目ごと1段深く（浅く）する。箇条書きでなければ null。これ以上動かせない時は、そのままの行を返す。
 * 字下げの幅は、親の記号の幅に合わせる（番号の下は空白2つだと子にならない）
 */
export function indentItems(lines: string[], first: number, last: number, dir: 1 | -1): string[] | null {
  const me = readItem(lines[first] ?? "");
  if (!me) return null;
  for (let i = first; i <= last; i++) {
    const l = lines[i] ?? "";
    if (!blank(l) && (indentOf(l) < me.indent || (indentOf(l) === me.indent && !readItem(l)))) return null;
  }
  while (last > first && blank(lines[last])) last--;
  const end = endOf(lines, last, me.indent);

  let to = me.indent;
  let prev = first - 1;
  while (prev >= 0 && (blank(lines[prev]) || indentOf(lines[prev] ?? "") > (dir > 0 ? me.indent : me.indent - 1))) prev--;
  const above = prev >= 0 ? readItem(lines[prev] ?? "") : null;
  if (dir > 0) {
    if (!above || above.indent !== me.indent) return lines;
    // もう子があれば、その子にそろえる
    const child = lines.slice(prev + 1, first).find((l) => readItem(l) && indentOf(l) > above.indent);
    to = child ? indentOf(child) : above.body;
  } else {
    if (!me.indent) return lines;
    to = above?.indent ?? 0;
  }
  const seq = sequence(lines, first);
  const tidy = inOrder(lines, seq);
  let out = lines.map((l, i) => (i >= first && i <= end ? shiftLine(l, to - me.indent) : l));
  if (me.num !== null) {
    const joined = sequence(out, first);
    if (joined[0] === first) out = renumber(out, first, 1);
    else if (inOrder(out, joined.filter((l) => l < first))) out = renumber(out, first);
  }
  // 抜けた後の並び。浅くした項目の下に残った物は、その子になるので 1 から
  const rest = seq.find((l) => l > end);
  if (rest !== undefined && tidy) out = renumber(out, rest, sequence(out, rest)[0] === rest ? 1 : undefined);
  return out;
}

/** 行を消した後の番号を詰める。at は消した所の行（after の行番号） */
export function closeGap(before: string[], after: string[], at: number): string[] {
  for (let i = at; i < after.length; i++) {
    const l = after[i] ?? "";
    if (blank(l)) continue;
    const it = readItem(l);
    if (!it) return after;
    if (it.num === null) continue;
    const old = sequence(before, i + before.length - after.length);
    if (!old.length || !inOrder(before, old)) return after;
    const seq = sequence(after, i);
    return renumber(after, i, seq[0] === i ? numberAt(before, old[0] ?? 0) : undefined);
  }
  return after;
}

/** 項目の中で改行する時の、次の行の頭の空白。項目でも、その続きの行でもなければ null */
export function continuation(lines: string[], line: number): string | null {
  const l = lines[line] ?? "";
  const me = readItem(l);
  if (me) return " ".repeat(me.body);
  const indent = indentOf(l);
  if (!indent || blank(l)) return null;
  for (let i = line - 1; i >= 0; i--) {
    const it = readItem(lines[i] ?? "");
    if (it && it.body <= indent) return " ".repeat(indent);
    if (it || blank(lines[i]) || !indentOf(lines[i] ?? "")) return null;
  }
  return null;
}

/** 項目の続きの行で Enter を押した時に始める、次の項目の記号。続きの行でなければ null */
export function nextMark(lines: string[], line: number): string | null {
  if (readItem(lines[line] ?? "") || continuation(lines, line) === null) return null;
  for (let i = line - 1; i >= 0; i--) {
    const l = lines[i] ?? "";
    const it = readItem(l);
    if (it) return l.slice(0, it.head).replace(/\[[xX]\]/, "[ ]").replace(/\d+/, (n) => String(Number(n) + 1));
  }
  return null;
}

/** line のある番号の並びを、先頭から続けて数え直す */
export const recount = (lines: string[], line: number) => ((readItem(lines[line] ?? "")?.num ?? null) === null ? lines : renumber(lines, line));

/**
 * 項目を離れた所へ動かした後の番号。抜けた並びと、入った並びの両方を続けて数え直す。
 * from は動かす前の行、to は動かした後の行、map は動かしていない行の新しい位置
 */
export function recountMoved(before: string[], after: string[], from: number, to: number, map: (line: number) => number): string[] {
  let out = after;
  const old = sequence(before, from);
  const [rest] = old.filter((l) => l !== from);
  if (rest !== undefined && inOrder(before, old)) {
    const at = map(rest);
    const seq = sequence(out, to);
    // 同じ並びの中で動いただけなら、1回で済む
    if (seq.includes(at)) return renumber(out, to, numberAt(before, old[0] ?? 0));
    out = renumber(out, at, sequence(out, at)[0] === at ? numberAt(before, old[0] ?? 0) : undefined);
  }
  const joined = sequence(out, to);
  const others = joined.filter((l) => l !== to);
  if (joined.length && inOrder(out, others)) out = renumber(out, to, joined[0] !== to ? undefined : others[0] === undefined ? 1 : numberAt(out, others[0]));
  return out;
}

/** 見出し・引用・表・コード・HTML の始まり。項目の中身にはしない */
const BLOCK = /^\s*(?:#{1,6}\s|>|\||`{3}|~~~|<|\$\$|-{3,}\s*$)/;

/**
 * 項目の中に、箇条書きか何行かの文を貼る。line は貼る行、col はその中の位置。
 * 箇条書きは同じ深さに並べ、文は1行を1つの項目にする。どちらでもなければ null（文字のまま貼る）
 */
export function pasteInList(lines: string[], line: number, col: number, text: string): { lines: string[]; line: number; col: number } | null {
  const cur = lines[line] ?? "";
  const me = readItem(cur);
  if (!me || col < me.head || blank(text)) return null;
  const got = text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "").split("\n");
  const [head, tail] = [cur.slice(0, col), cur.slice(col)];
  const empty = blank(cur.slice(me.head));
  let put: string[];
  let end: number;
  const base = Math.min(...got.filter((l) => !blank(l)).map(indentOf));
  const flat = got.map((l) => l.slice(base));
  if (readItem(flat[0] ?? "")) {
    if (!empty && !blank(tail)) return null;
    if (flat.some((l) => !blank(l) && !indentOf(l) && !readItem(l))) return null;
    const items = flat.map((l) => (blank(l) ? "" : " ".repeat(me.indent) + l));
    put = empty ? items : [head, ...items];
    end = put.at(-1)?.length ?? 0;
  } else {
    if (got.length < 2 || got.some((l) => blank(l) || BLOCK.test(l) || readItem(l))) return null;
    const mark = cur.slice(0, me.head).replace(/\[[xX]\]/, "[ ]");
    const numbered = (i: number) => (me.num === null ? mark : mark.replace(/\d+/, String(me.num + i)));
    put = got.map((l, i) => (i ? numbered(i) + l.trim() : head + l.trim()));
    end = put.at(-1)?.length ?? 0;
    put[put.length - 1] += tail;
  }
  const tidy = inOrder(lines, sequence(lines, line));
  let out = [...lines.slice(0, line), ...put, ...lines.slice(line + 1)];
  const at = line + put.length - 1;
  if (me.num !== null && tidy && sequence(out, line).length) {
    const before = out[at]?.length ?? 0;
    out = renumber(out, line);
    end += (out[at]?.length ?? 0) - before;
  }
  return { lines: out, line: at, col: end };
}
