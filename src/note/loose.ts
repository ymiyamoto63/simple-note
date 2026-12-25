import { searchFold } from "../../shared/normalize";

/**
 * 検索での表記の揺れ。「ユーザー」と「ユーザ」、「打ち合わせ」と「打合せ」のように、有っても無くてもよい文字を見分ける。
 * opt の部分は無くても合う。dropped は、打った語尾の「ー」を省いて探す印。
 */
export type Token = { text: string; opt: boolean; dropped?: boolean };

/** （）の中は省かれることのある送り仮名。書き方が割れやすい、仕事でよく使う言葉だけを載せる */
const OKURIGANA =
  "打(ち)合(わ)(せ) 問(い)合(わ)(せ) 組(み)合(わ)(せ) 申(し)込(み) 申(し)入(れ) 取(り)消(し) 取(り)組(み) 取(り)扱(い) 取(り)込(み) 取(り)決(め) 取(り)引(き) " +
  "受(け)付(け) 受(け)入(れ) 受(け)取(り) 引(き)継(ぎ) 引(き)渡(し) 引(き)当(て) 締(め)切(り) 切(り)替(え) 差(し)替(え) 差(し)戻(し) 見積(も)(り) 見直(し) " +
  "割(り)当(て) 割(り)込(み) 振(り)込(み) 振(り)替(え) 売(り)上(げ) 買(い)上(げ) 立(ち)上(げ) 立(ち)会(い) 払(い)戻(し) 支払(い) 書(き)込(み) 読(み)込(み) 貼(り)付(け) " +
  "呼(び)出(し) 繰(り)返(し) 手続(き) 持(ち)込(み) 持(ち)帰(り) 積(み)立(て) 積(み)上(げ) 洗(い)出(し) 棚卸(し) 埋(め)込(み) 組(み)込(み) 並(び)替(え) 置(き)換(え) 折(り)返(し) 仕入(れ) 絞(り)込(み) 作(り)直(し)";
const words = OKURIGANA.split(" ").map((w) => [...w.matchAll(/\((.+?)\)|([^()]+)/g)].map((m): Token => ({ text: m[1] ?? m[2] ?? "", opt: !!m[1] })));
const source = (tokens: Token[]) => tokens.map((t) => (t.opt ? `(${t.text})?` : `(${t.text})`)).join("");
const okurigana = words.map((tokens) => ({ tokens, re: new RegExp(source(tokens), "y") }));

/** カタカナ語（か、「ー」を含むかな）。最後の「ー」は、3文字以上の語なら省いても付けてもよい */
const KANA = /[ァ-ヺー]+|[ぁ-ゖ]+ー[ぁ-ゖー]*/y;

/** 検索の言葉を、必ず要る部分と省ける部分に分ける。text は searchFold 済みの形 */
export function looseTokens(term: string): Token[] {
  const s = term.normalize("NFKC").toLowerCase();
  const out: Token[] = [];
  const add = (text: string, opt = false) => {
    const last = out.at(-1);
    if (!opt && last && !last.opt) last.text += searchFold(text);
    else if (text) out.push({ text: searchFold(text), opt });
  };
  for (let i = 0; i < s.length; ) {
    KANA.lastIndex = i;
    const kana = KANA.exec(s)?.[0];
    if (kana) {
      const base = kana.replace(/ー+$/, "");
      if (base.length >= 3) {
        add(base);
        out.push({ text: "ー", opt: true, dropped: base !== kana });
      } else add(kana);
      i += kana.length;
      continue;
    }
    const hit = okurigana.find((w) => s[i] === w.tokens[0]?.text[0] && ((w.re.lastIndex = i), w.re.test(s)));
    if (hit) {
      for (const t of hit.tokens) add(t.text, t.opt);
      i = hit.re.lastIndex;
      continue;
    }
    add(s.charAt(i++));
  }
  return out;
}

export const escapeRe = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");

/** searchFold した文から探す式。揺れの無い言葉は null（速い indexOf で済む） */
function looseRegExp(term: string): RegExp | null {
  const tokens = looseTokens(term);
  if (!tokens.some((t) => t.opt)) return null;
  return new RegExp(tokens.map((t) => (t.opt ? `(?:${escapeRe(t.text)})?` : escapeRe(t.text))).join(""), "g");
}

export type Finder = (text: string, from: number) => { at: number; length: number } | null;
/** searchFold した文の中を、from から後ろへ探す。言葉が空なら null */
export function finder(term: string): Finder | null {
  const plain = searchFold(term);
  if (!plain) return null;
  const re = looseRegExp(term);
  if (!re)
    return (text, from) => {
      const at = text.indexOf(plain, from);
      return at < 0 ? null : { at, length: plain.length };
    };
  return (text, from) => {
    re.lastIndex = from;
    const m = re.exec(text);
    return m && { at: m.index, length: m[0].length };
  };
}
