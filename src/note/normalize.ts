/** 検索用の正規化: NFKC（全角英数・半角カナを統一）→ 小文字 → カタカナをひらがなに */
export function fold(s: string): string {
  return kanaFold(s.normalize("NFKC").toLowerCase());
}

/** 文字数を変えずにカタカナ→ひらがな。表示用テキストと位置を合わせるため */
function kanaFold(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += c >= 0x30a1 && c <= 0x30f6 ? String.fromCharCode(c - 0x60) : s.charAt(i);
  }
  return out;
}

/** 人名などの異体字と、見分けにくい記号。左の字を右の字とみなす（すべて1文字どうしなので、文字の位置は変わらない） */
const VARIANTS = "髙高 﨑崎 邊辺 邉辺 澤沢 齋斎 齊斎 斉斎 濵浜 濱浜 嶋島 嶌島 廣広 國国 栁柳 櫻桜 眞真 惠恵 瀨瀬 德徳 龍竜 藏蔵 將将 淺浅 曾曽 黑黒 靑青 淸清 增増 緖緒 會会 學学 榮栄 條条 圓円 壽寿 萬万 與与 冨富 舘館 〜~ −- ‐- ‑- –- —- ―-";
const variant = new Map(VARIANTS.split(" ").map((v) => [v.charAt(0), v.charAt(1)]));
const VARIANT_RE = new RegExp(`[${[...variant.keys()].join("")}]`, "g");
/** 1文字を、同じとみなす字の一覧にする（自分は含まない） */
export const variantsOf = (c: string) => [...variant].filter(([, to]) => to === c).map(([from]) => from);

/**
 * 探すための正規化。fold に加えて「髙橋」と「高橋」なども同じとみなす。
 * 人が同じかどうか（斉藤さんと斎藤さん）の判断には使わない
 */
export const searchFold = (s: string) => fold(s).replace(VARIANT_RE, (c) => variant.get(c) ?? c);

/** Cmd+K 用のあいまい一致。部分一致を最優先し、次に「順番どおりに含む」を連続度と語頭で加点 */
export function fuzzyScore(query: string, target: string): number {
  if (!query) return 1;
  const idx = target.indexOf(query);
  if (idx >= 0) return 1000 - idx + (idx === 0 ? 500 : 0) + (target.length === query.length ? 1000 : 0);
  let score = 0;
  let ti = 0;
  let run = 0;
  for (let qi = 0; qi < query.length; qi++) {
    const ch = query.charAt(qi);
    if (ch === " ") continue;
    const found = target.indexOf(ch, ti);
    if (found < 0) return 0;
    run = found === ti ? run + 1 : 1;
    score += 10 + run * 5 + (found === 0 || /[\s\-_/・]/.test(target[found - 1] ?? "") ? 15 : 0);
    ti = found + 1;
  }
  return score;
}
