/** 日本語入力のまま打った行頭の記号を、Markdown の記号に直す */
const FULL = /[^\x20-\x7e\t]/;
const HEAD = /^([ \t]*(?:>[ ]?)*)(?:([#＃]{1,6})|([-*+・－−ー＊＋])(?:[ 　]?([[［][ 　xXｘＸ]?[\]］]))?|([0-9０-９]{1,3})([.)．。）])|([>＞]))[ 　]$/;

/**
 * before は行頭からカーソルまで（空白を打った直後）。直すなら新しい文字、そのままでよければ null。
 * 半角と同じく、記号の後ろに空白を打つまでは何もしない（「・」や「１．」を文字として使えるように）
 */
export function markerFromFullwidth(before: string): string | null {
  const m = HEAD.exec(before);
  if (!m || !FULL.test(before)) return null;
  const [, lead, hash, bullet, box, num, dot, quote] = m;
  if (hash) return `${lead}${"#".repeat(hash.length)} `;
  if (num) return `${lead}${num.normalize("NFKC")}${/[)）]/.test(dot ?? "") ? ")" : "."} `;
  if (quote) return `${lead}> `;
  const mark = bullet === "*" || bullet === "＊" ? "*" : bullet === "+" || bullet === "＋" ? "+" : "-";
  return `${lead}${mark} ${box ? (/[xｘ]/i.test(box) ? "[x] " : "[ ] ") : ""}`;
}

const DOT_LINE = /^([ \t　]*)・(.*)$/;
/** 「・」で始まる行で Enter を押した時に、次の行の頭に入れる文字。中身が無ければ "" （箇条書きをやめる）。対象外は null */
export function nextDotLine(line: string, col: number): string | null {
  const m = DOT_LINE.exec(line);
  const [, lead = "", text = ""] = m ?? [];
  if (!m || col <= lead.length) return null;
  return text.trim() ? `${lead}・` : "";
}
