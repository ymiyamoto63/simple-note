/** 箇条書きの項目を、下の項目ごと上下に動かす。line は 0 始まりの行番号 */

const ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])(?:\s|$)/;
const indentOf = (l: string) => l.length - l.trimStart().length;

/** from〜to の行を next に置き換える。moved は動かした項目の新しい先頭の行 */
export type Move = { from: number; to: number; next: string[]; moved: number };

/**
 * first〜last の行にある項目を動かす。箇条書きでなければ null（1行ずつ動かす標準の動きに任せる）。
 * 動かす先が無ければ "stay"。
 */
export function moveItem(at: (line: number) => string, count: number, first: number, last: number, dir: -1 | 1): Move | "stay" | null {
  const head = ITEM.exec(at(first));
  if (!head) return null;
  const indent = indentOf(at(first));
  /** line の項目の最後の行（下の項目と、字下げした続きの行を含む） */
  const endOf = (line: number, depth: number) => {
    let end = line;
    for (let i = line + 1; i < count; i++) {
      const l = at(i);
      if (!l.trim()) continue; // 空行の先が続きなら含める
      if (indentOf(l) <= depth) break;
      end = i;
    }
    return end;
  };
  // 選んだ行に、浅い行や箇条書きの外が混ざっていたら任せる
  for (let i = first; i <= last; i++) if (at(i).trim() && (indentOf(at(i)) < indent || (indentOf(at(i)) === indent && !ITEM.test(at(i))))) return null;
  while (last > first && !at(last).trim()) last--;
  const end = Math.max(last, endOf(last, indent));
  const lines = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => at(a + i));

  if (dir < 0) {
    let prev = first - 1;
    while (prev >= 0 && (!at(prev).trim() || indentOf(at(prev)) > indent)) prev--;
    const same = prev >= 0 && indentOf(at(prev)) === indent && ITEM.test(at(prev));
    if (same) {
      const prevEnd = endOf(prev, indent);
      const [a, b] = swapNumbers(lines(prev, prevEnd), lines(first, end));
      return { from: prev, to: end, next: [...b, ...lines(prevEnd + 1, first - 1), ...a], moved: prev };
    }
    // 親の最初の子は、親の1つ前の項目の下へ
    if (indent && prev >= 0) {
      let uncle = prev - 1;
      const depth = indentOf(at(prev));
      while (uncle >= 0 && (!at(uncle).trim() || indentOf(at(uncle)) > depth)) uncle--;
      if (!ITEM.test(at(prev)) || uncle < 0 || indentOf(at(uncle)) !== depth || !ITEM.test(at(uncle))) return "stay";
      return { from: prev, to: end, next: [...lines(first, end), ...lines(prev, first - 1)], moved: prev };
    }
    if (first === 0) return "stay";
    return { from: first - 1, to: end, next: [...lines(first, end), at(first - 1)], moved: first - 1 };
  }

  let next = end + 1;
  while (next < count && !at(next).trim()) next++;
  if (next < count && indentOf(at(next)) === indent && ITEM.test(at(next))) {
    const nextEnd = endOf(next, indent);
    const [a, b] = swapNumbers(lines(first, end), lines(next, nextEnd));
    const gap = lines(end + 1, next - 1);
    return { from: first, to: nextEnd, next: [...b, ...gap, ...a], moved: first + b.length + gap.length };
  }
  // 親の最後の子は、親の次の項目の一番上へ
  if (indent) {
    if (next >= count || !ITEM.test(at(next)) || !hasParentAt(at, first, indentOf(at(next)))) return "stay";
    const over = lines(end + 1, next);
    return { from: first, to: next, next: [...over, ...lines(first, end)], moved: first + over.length };
  }
  if (end + 1 >= count) return "stay";
  return { from: first, to: end + 1, next: [at(end + 1), ...lines(first, end)], moved: first + 1 };
}

/** line の親（すぐ外側の項目）の字下げが depth か */
function hasParentAt(at: (line: number) => string, line: number, depth: number) {
  const indent = indentOf(at(line));
  for (let i = line - 1; i >= 0; i--) {
    if (at(i).trim() && indentOf(at(i)) < indent) return indentOf(at(i)) === depth && ITEM.test(at(i));
  }
  return false;
}

/** 番号の付いた項目どうしなら、番号は場所に残す（けたが違うと下の項目の字下げが合わなくなるので、そのまま） */
function swapNumbers(a: string[], b: string[]): [string[], string[]] {
  const [[headA = "", ...restA], [headB = "", ...restB]] = [a, b];
  const [x, y] = [ITEM.exec(headA)?.[2], ITEM.exec(headB)?.[2]];
  if (!x || !y || x.length !== y.length) return [a, b];
  return [[headA.replace(/\d+/, y), ...restA], [headB.replace(/\d+/, x), ...restB]];
}
