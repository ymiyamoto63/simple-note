/**
 * Markdown の飾り（リンク・太字・斜体・取り消し線・コード）を外した文字。
 * 飾りとして働いている記号だけを外す（user_id の _ や 3~5 の ~ は残す）
 */
export function stripMarks(s: string): string {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split(/(`[^`]+`)/)
    .map((t, i) =>
      i % 2
        ? t.slice(1, -1)
        : t
            .replace(/\*\*([^*]+)\*\*/g, "$1")
            .replace(/~~([^~]+)~~/g, "$1")
            .replace(/(?<![\w=])==(?![\s=])([^=\n]+?)(?<!\s)==(?![\w=])/g, "$1")
            .replace(/\*([^\s*](?:[^*]*[^\s*])?)\*/g, "$1")
            .replace(/(?<![\p{L}\p{N}_])_([^\s_](?:[^_]*[^\s_])?)_(?![\p{L}\p{N}_])/gu, "$1"),
    )
    .join("")
    .trim();
}
