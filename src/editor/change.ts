import type { EditorState } from "@codemirror/state";

/** cur を next にする、前後の共通部分を除いた最小の置換 */
export function smallestChange(cur: string, next: string) {
  let start = 0;
  const max = Math.min(cur.length, next.length);
  while (start < max && cur.charCodeAt(start) === next.charCodeAt(start)) start++;
  let endA = cur.length;
  let endB = next.length;
  while (endA > start && endB > start && cur.charCodeAt(endA - 1) === next.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: next.slice(start, endB) };
}

export const linesOf = (state: EditorState) => state.doc.toString().split("\n");

/** 行数の変わらない書き換えを、行ごとの小さな置換にする（カーソルと選択が、文字に付いたまま動くように） */
export function lineChanges(cur: string[], next: string[]) {
  const out: { from: number; to: number; insert: string }[] = [];
  let at = 0;
  cur.forEach((l, i) => {
    const n = next[i] ?? l;
    if (l !== n) {
      const c = smallestChange(l, n);
      out.push({ from: at + c.from, to: at + c.to, insert: c.insert });
    }
    at += l.length + 1;
  });
  return out;
}
