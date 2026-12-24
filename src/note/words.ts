/** 日本語を単語に分ける（ブラウザ内蔵の辞書を使う）。無いブラウザでは null を返し、今までどおりの動きに任せる */
const segmenter = typeof Intl === "object" && "Segmenter" in Intl ? new Intl.Segmenter("ja", { granularity: "word" }) : null;
// 漢字の範囲は、見た目の同じ別の字に化けないようコードで書く
export const hasJapanese = (s: string) => /[ぁ-ゖァ-ヺー々〆ｦ-ﾟ\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(s);

/** 長い行でも一瞬で済むよう、近くだけを読む */
const NEAR = 200;
const KANJI = /^[々\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+$/;

/** 行の col の近くにある語の区切り（0 始まりの位置、昇順） */
function breaks(line: string, col: number): number[] | null {
  if (!segmenter) return null;
  const from = Math.max(0, col - NEAR);
  const to = Math.min(line.length, col + NEAR);
  const words = [...segmenter.segment(line.slice(from, to))];
  // 辞書は「議事｜録」「担当｜者」と分けるので、漢字1文字は前の漢字の語に付ける
  const suffix = (word: string, before = "") => KANJI.test(word) && word.length === 1 && KANJI.test(before);
  return words.filter((w, i) => !suffix(w.segment, words[i - 1]?.segment)).map((s) => from + s.index).concat(to);
}

/** col を含む語。bias が負なら左の文字、正なら右の文字で決める。日本語でなければ null */
export function wordAt(line: string, col: number, bias: number): { from: number; to: number } | null {
  const at = (bias < 0 && col > 0) || col >= line.length ? col - 1 : col;
  if (at < 0 || !hasJapanese(line.charAt(at))) return null;
  const all = breaks(line, at) ?? [];
  const i = all.findIndex((b) => b > at);
  const [from, to] = i > 0 ? all.slice(i - 1, i + 1) : [];
  return from !== undefined && to !== undefined ? { from, to } : null;
}

/**
 * 単語ごとの移動・削除で止まる位置。limit は、日本語をひとかたまりとみなす元の動きで止まる位置。
 * 間に日本語が無ければ limit のまま
 */
export function wordStop(line: string, col: number, limit: number): number {
  const [a, b] = col < limit ? [col, limit] : [limit, col];
  if (!hasJapanese(line.slice(a, b))) return limit;
  const inside = (breaks(line, col) ?? []).filter((p) => p > a && p < b);
  // 空白だけを越えて止まらない
  const stop = (col < limit ? inside : inside.reverse()).find((p) => line.slice(Math.min(p, col), Math.max(p, col)).trim());
  return stop ?? limit;
}
