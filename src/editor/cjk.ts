import { Autolink, type BlockContext, InlineContext, type LeafBlock, type LeafBlockParser, type Line, type MarkdownConfig } from "@lezer/markdown";

/**
 * Markdown の決まりは単語を空白で区切る言葉が前提なので、空白を挟まない日本語でも働くように少しだけゆるめる。
 * 本文は書き換えない（読み方だけを変える）。
 */

/** 日本語の文字と、全角の記号・かっこ */
const JA = "\\u3000-\\u30ff\\u31f0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef";
const ja = new RegExp(`[${JA}]`);
const punctuation = /[\p{S}\p{P}]/u;
const space = /\s|^$/;

/** 記号の列が、強調の始まり・終わりになれるか（before と after はすぐ外側・内側の1文字） */
function sides(before: string, after: string) {
  const [jb, jaAfter] = [ja.test(before), ja.test(after)];
  // 全角の記号は普通の文字とみなす。半角の記号の外側は、空白だけでなく日本語でもよい
  const [pb, pa] = [!jb && punctuation.test(before), !jaAfter && punctuation.test(after)];
  const [sb, sa] = [space.test(before), space.test(after)];
  return { open: !sa && (!pa || sb || pb || jb), close: !sb && (!pb || sa || pa || jaAfter) };
}

const highlight = { resolve: "Highlight", mark: "HighlightMark" };
const strike = { resolve: "Strikethrough", mark: "StrikethroughMark" };
/** 標準の URL の読み方 */
const [autolink] = Autolink.parseInline ?? [];
const urlStart = /^(?:https?:\/\/|www\.)/;
const urlStop = new RegExp(`[${JA}\\s]`, "g");

/** 「http://サーバー名:8080/…」。標準の読み方は、ドットの無いホスト名をリンクにしない */
const localUrl = new RegExp(`https?://[A-Za-z0-9][\\w-]*(?::\\d+)?(?:[/?#][^\\s<${JA}]*)?(?![\\w.:@-])`, "y");
function localUrlEnd(text: string, at: number) {
  if (at && /\w/.test(text.charAt(at - 1))) return -1;
  localUrl.lastIndex = at;
  let url = localUrl.exec(text)?.[0];
  if (!url) return -1;
  // 文の終わりの記号と、対になっていないかっこは含めない
  while (/[?!.,:*_~]$/.test(url) || (url.endsWith(")") && url.split(")").length > url.split("(").length)) url = url.slice(0, -1);
  return at + url.length;
}

const NOTE = /^\[\^[^\]\s]+\]:/;
/** 脚注の中身「[^1]: …」。続けて書いた次の脚注は、別の脚注にする */
class FootnoteParser implements LeafBlockParser {
  nextLine(cx: BlockContext, line: Line, leaf: LeafBlock) {
    return NOTE.test(line.text) && this.finish(cx, leaf);
  }
  finish(cx: BlockContext, leaf: LeafBlock) {
    const mark = NOTE.exec(leaf.content)?.[0].length ?? 0;
    const at = leaf.start + mark;
    cx.addLeafElement(leaf, cx.elt("Footnote", leaf.start, leaf.start + leaf.content.length, [cx.elt("FootnoteMark", leaf.start, at), ...cx.parser.parseInline(leaf.content.slice(mark), at)]));
    return true;
  }
}

/** 標準の読み方と同じ名前で渡すと、置き換わる */
export const cjkMarkdown: MarkdownConfig = {
  defineNodes: ["Highlight", "HighlightMark", "FootnoteRef", { name: "Footnote", block: true }, "FootnoteMark"],
  parseBlock: [{ name: "Footnote", before: "LinkReference", leaf: (_cx, leaf) => (NOTE.test(leaf.content) ? new FootnoteParser() : null) }],
  parseInline: [
    {
      // 「==強調==」。a==1 のような式と取り違えないよう、外側が半角の英数字の時は読まない
      name: "Highlight",
      after: "Emphasis",
      parse(cx, next, pos) {
        if (next !== 61 /* = */ || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61 || cx.char(pos - 1) === 61) return -1;
        const [before, after] = [cx.slice(pos - 1, pos), cx.slice(pos + 2, pos + 3)];
        const { open, close } = sides(before, after);
        return cx.addDelimiter(highlight, pos, pos + 2, open && !/\w/.test(before), close && !/\w/.test(after));
      },
    },
    {
      name: "FootnoteRef",
      before: "Link",
      parse(cx, next, pos) {
        if (next !== 91 /* [ */ || cx.char(pos + 1) !== 94 /* ^ */) return -1;
        const m = /^\[\^[^\]\s[]+\](?!\()/.exec(cx.slice(pos, Math.min(cx.end, pos + 60)));
        return m ? cx.addElement(cx.elt("FootnoteRef", pos, pos + m[0].length)) : -1;
      },
    },
    {
      // 「**「重要」**です」を太字にする。_ は user_id のような語の途中に多いので、標準のまま
      name: "CjkEmphasis",
      before: "Emphasis",
      parse(cx, next, start) {
        if (next !== 42 /* * */) return -1;
        let end = start + 1;
        while (cx.char(end) === next) end++;
        const { open, close } = sides(cx.slice(start - 1, start), cx.slice(end, end + 1));
        return cx.addDelimiter(InlineContext.emphasisAsterisk, start, end, open, close);
      },
    },
    {
      name: "Strikethrough",
      parse(cx, next, pos) {
        if (next !== 126 /* ~ */ || cx.char(pos + 1) !== 126 || cx.char(pos + 2) === 126) return -1;
        const { open, close } = sides(cx.slice(pos - 1, pos), cx.slice(pos + 2, pos + 3));
        return cx.addDelimiter(strike, pos, pos + 2, open, close);
      },
    },
    {
      // 「https://example.com/docsを参照」の「を参照」をリンクに含めない
      name: "Autolink",
      parse(cx, next, pos) {
        if (!autolink) return -1;
        const at = pos - cx.offset;
        if (next !== 104 /* h */ && next !== 119 /* w */) return autolink.parse(cx, next, pos);
        if (!urlStart.test(cx.text.slice(at, at + 8))) return autolink.parse(cx, next, pos);
        const local = localUrlEnd(cx.text, at);
        // [名前](URL) の名前の中では、標準の読み方と同じくかっこの扱いが難しいので任せる
        if (local > 0 && !cx.hasOpenLink) return cx.addElement(cx.elt("URL", pos, local + cx.offset));
        urlStop.lastIndex = at;
        const stop = urlStop.exec(cx.text);
        if (!stop || !ja.test(stop[0])) return autolink.parse(cx, next, pos);
        // 日本語の手前で文が終わっているものとして、標準の読み方に任せる
        return autolink.parse(Object.create(cx, { text: { value: cx.text.slice(0, stop.index) } }) as typeof cx, next, pos);
      },
    },
  ],
};
