import { escapeRe, finder, looseTokens } from "./loose";
import { fold, searchFold, variantsOf } from "../../shared/normalize";

export type Range = { from: number; to: number };

/** HTML タグとリンク・画像の URL を同じ長さの空白にする（検索にもスニペットにも出さない） */
export function blankMarkup(s: string) {
  const blank = (m: string) => " ".repeat(m.length);
  return s.replace(/<\/?[a-zA-Z][^>\n]*>/g, blank).replace(/\]\([^)\n]*\)/g, (m) => "]" + blank(m.slice(1)));
}

/**
 * 検索語が本文のどこにあるか。検索と同じ正規化（全角半角・大文字小文字・かなカナ・表記の揺れ）で比べ、元の本文の位置を返す。
 * 先頭は、検索結果の抜粋に出ていた場所（最初の語の最初の出現）。
 */
export function findTerms(body: string, terms: string[], max = 500): Range[] {
  const wanted = terms.map(finder).filter((f) => f !== null);
  if (!wanted.length) return [];
  // 正規化で文字数が変わることがあるので、1文字（濁点・半濁点は前の文字と一緒）ずつ元の位置を覚える
  let folded = "";
  const at: number[] = [];
  const end: number[] = [];
  for (const m of blankMarkup(body).matchAll(/[^][\u3099\u309a\uff9e\uff9f]*/gu)) {
    const f = searchFold(m[0]);
    for (let i = 0; i < f.length; i++) {
      at.push(m.index);
      end.push(m.index + m[0].length);
    }
    folded += f;
  }
  const out: Range[] = [];
  for (const t of wanted) {
    for (let m = t(folded, 0); m && out.length < max; m = t(folded, m.at + m.length)) {
      const from = at[m.at];
      const to = end[m.at + m.length - 1];
      if (from !== undefined && to !== undefined) out.push({ from, to });
    }
  }
  return out;
}

/** 開いた後に見せる場所。line はその行そのもの（やること・お知らせ）、terms は光らせる言葉（検索） */
export type Jump = { terms?: string[]; line?: string };

/** 見せる場所を決める。main が画面に出す位置、hits が光らせる範囲 */
export function locate(body: string, j: Jump): { main: Range; hits: Range[] } | null {
  const hits = findTerms(body, j.terms ?? []);
  if (j.line) {
    const m = `\n${body}\n`.indexOf(`\n${j.line}\n`);
    if (m >= 0) {
      const line = { from: m, to: m + j.line.length };
      const inside = hits.filter((h) => h.from >= line.from && h.to <= line.to);
      return { main: line, hits: inside.length ? inside : [line] };
    }
  }
  const [first] = hits;
  return first ? { main: first, hits } : null;
}

const HALF = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝｧｨｩｪｫｬｭｮｯｰ";
/** 半角カナ（濁点付きは2文字）を、fold した形から引く表 */
const halfOf = new Map<string, string>();
for (const h of HALF) for (const mark of ["", "ﾞ", "ﾟ"]) if ([...fold(h + mark)].length === 1) halfOf.set(fold(h + mark), h + mark);

/** 全角半角・大文字小文字・かなカナ・異体字・送り仮名の、どの書き方にも合う正規表現（大文字小文字は i フラグに任せる） */
export function loosePattern(term: string): string {
  return looseTokens(term)
    .map(({ text, opt, dropped }) => {
      const s = [...text].map(anyForm).join("");
      if (!opt) return s;
      // 打った語尾の「ー」が無くてもよいのは、カタカナ語がそこで終わっている時だけ（「センター」で「せんたく」は拾わない）
      return dropped ? `(?:${s}|(?<![ぁ-ゖ])(?![ァ-ヺーｦ-ﾟ]))` : `(?:${s})?`;
    })
    .join("");
}

function anyForm(c: string): string {
  const code = c.charCodeAt(0);
  const forms = new Set([c, ...variantsOf(c)]);
  if (code >= 0x21 && code <= 0x7e) forms.add(String.fromCharCode(code + 0xfee0));
  if (code >= 0x3041 && code <= 0x3096) forms.add(String.fromCharCode(code + 0x60));
  if (c === " ") forms.add("　");
  const half = halfOf.get(c);
  if (half) forms.add(half);
  return forms.size === 1 ? escapeRe(c) : `(?:${[...forms].map(escapeRe).join("|")})`;
}
