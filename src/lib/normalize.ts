/** 検索用の正規化: NFKC（全角英数・半角カナを統一）→ 小文字 → カタカナをひらがなに */
export function fold(s: string): string {
  return kanaFold(s.normalize("NFKC").toLowerCase());
}

/** 文字数を変えずにカタカナ→ひらがな。表示用テキストと位置を合わせるため */
export function kanaFold(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += c >= 0x30a1 && c <= 0x30f6 ? String.fromCharCode(c - 0x60) : s[i];
  }
  return out;
}

/** Cmd+K 用のあいまい一致。部分一致を最優先し、次に「順番どおりに含む」を連続度と語頭で加点 */
export function fuzzyScore(query: string, target: string): number {
  if (!query) return 1;
  const idx = target.indexOf(query);
  if (idx >= 0) return 1000 - idx + (idx === 0 ? 500 : 0) + (target.length === query.length ? 1000 : 0);
  let score = 0;
  let ti = 0;
  let run = 0;
  for (let qi = 0; qi < query.length; qi++) {
    const ch = query[qi];
    if (ch === " ") continue;
    const found = target.indexOf(ch, ti);
    if (found < 0) return 0;
    run = found === ti ? run + 1 : 1;
    score += 10 + run * 5 + (found === 0 || /[\s\-_/・]/.test(target[found - 1] ?? "") ? 15 : 0);
    ti = found + 1;
  }
  return score;
}
