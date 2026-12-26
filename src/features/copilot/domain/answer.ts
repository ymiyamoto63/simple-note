import { fenceScanner } from "../../../../shared/fence";
import { labelOf, linkTo } from "../../../note/pasteUrl";

/** Copilot の答えの整え方 */

/** 答えから本文に入れる所だけを取り出す。```markdown の中か、全体を包んだコードブロックの中。図やコードのブロックはそのまま */
export function cleanAnswer(answer: string): string {
  const text = answer.replace(/\r\n?/g, "\n").trim();
  const blocks = fences(text);
  const md = blocks.filter((b) => /^(?:markdown|md)$/i.test(b.lang));
  const [only] = blocks;
  const inner = md.length === 1 ? md[0]?.code : blocks.length === 1 && only?.whole && !only.lang ? only.code : undefined;
  // 渡した時の囲み（"""）ごと返ってくることがある
  return (inner ?? text).replace(/^"""[ \t]*\n/, "").replace(/\n"""[ \t]*$/, "").trim();
}

type Fence = { lang: string; code: string; whole: boolean };
function fences(text: string): Fence[] {
  const out: Fence[] = [];
  const lines = text.split("\n");
  const inFence = fenceScanner();
  let from = -1;
  const close = (to: number, next: number) => {
    out.push({ lang: /^\s*[`~]+\s*([\w+-]*)/.exec(lines[from] ?? "")?.[1] ?? "", code: lines.slice(from + 1, to).join("\n"), whole: from === 0 && next === lines.length });
    from = -1;
  };
  lines.forEach((l, i) => {
    const inside = inFence(l);
    if (inside && from < 0) from = i;
    // 閉じる行も「中」と数えるので、開いた行の次からは記号だけの行で閉じる
    else if (inside && /^\s*(?:`{3,}|~{3,})\s*$/.test(l) && closes(lines[from] ?? "", l)) close(i, i + 1);
  });
  if (from >= 0) close(lines.length, lines.length);
  return out;
}
const mark = (l: string) => /^\s*(`+|~+)/.exec(l)?.[1] ?? "";
const closes = (open: string, end: string) => mark(end)[0] === mark(open)[0] && mark(end).length >= mark(open).length;

/** 答えの中の、このアプリのページへの URL を、本文に書くリンク（/p/ID）にする */
export function localLinks(text: string, titleOf: (id: string) => string | undefined): string {
  const url = /https?:\/\/[^\s()<>[\]]*?(?:\/p\/|#p-)(\w+)((?:#|~)[^\s()<>[\]]*)?/;
  const path = (id: string, at = "") => `/p/${id}${at.replace(/^~/, "#")}`;
  return text
    .replace(new RegExp(`\\]\\(<?${url.source}>?\\)`, "g"), (all, id: string, at?: string) => (titleOf(id) === undefined ? all : `](${path(id, at)})`))
    .replace(new RegExp(`<?${url.source}>?`, "g"), (all, id: string, at?: string) => {
      const title = titleOf(id);
      return title === undefined ? all : linkTo(labelOf(title) || "無題", path(id, at));
    });
}
