import { fenceScanner } from "../../../../shared/fence";
import { lineDiff } from "../../../note/merge";
import { labelOf, linkTo } from "../../../note/pasteUrl";
import { isTableRule } from "../../tables/domain/table";

/** Copilot の答えの整え方と、元の文章との比べ方 */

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

const MERMAID = /^\s*(?:flowchart|graph|erDiagram|sequenceDiagram|stateDiagram(?:-v2)?|gantt|classDiagram|mindmap|timeline|journey|pie|C4\w+|architecture-beta|block-beta)\b/;
/** 答えの中の図。無ければ null。言葉の印が無くても、中身が Mermaid なら図とみなす */
export function diagramOf(answer: string): string | null {
  const text = answer.replace(/\r\n?/g, "\n").trim();
  const found = fences(text).find((b) => b.lang.toLowerCase() === "mermaid" || MERMAID.test(b.code))?.code ?? (MERMAID.test(text) ? text : null);
  return found?.trim() || null;
}

/** 答えの中の最初の表。無ければ null */
export function tableOf(answer: string): string | null {
  const lines = answer.replace(/\r\n?/g, "\n").split("\n");
  const rule = lines.findIndex((l, i) => i > 0 && isTableRule(l) && /\|/.test(lines[i - 1] ?? ""));
  if (rule < 0) return null;
  let to = rule + 1;
  while (/\|/.test(lines[to] ?? "")) to++;
  return to > rule + 1 ? lines.slice(rule - 1, to).map((l) => l.trim()).join("\n") : null;
}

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

// ---- 違い ----

/** 続いている変わらない行か、変わった1か所 */
export type Part = { same: string[] } | { id: number; del: string[]; add: string[] };

/** 元の文章と答えの違いを、1か所ずつに分ける。空行や行末の空白だけの違いは、違いとみなさない */
export function partsOf(before: string, after: string): Part[] {
  const out: Part[] = [];
  let del: string[] = [];
  let add: string[] = [];
  let id = 0;
  const same = (text: string[]) => {
    const last = out.at(-1);
    if (last && "same" in last) last.same.push(...text);
    else if (text.length) out.push({ same: text });
  };
  const solid = (l: string[]) => l.map((s) => s.trimEnd()).filter(Boolean).join("\n");
  const close = () => {
    if (solid(del) === solid(add)) same(del);
    else out.push({ id: id++, del, add });
    del = [];
    add = [];
  };
  for (const d of lineDiff(before, after)) {
    if (d.kind === "del") del.push(d.text);
    else if (d.kind === "add") add.push(d.text);
    else {
      close();
      same([d.text]);
    }
  }
  close();
  return out;
}

const count = (l: string[]) => l.filter((s) => s.trim()).length;
/** 行が大きく減る所か。答えが途中で切れていることがあるので、はじめは選ばずにおく */
export const losesLines = (p: { del: string[]; add: string[] }) => count(p.del) - count(p.add) >= 3;

/** 選んだ所だけを答えの文にした文章 */
export const mergeParts = (parts: Part[], chosen: (id: number) => boolean) => parts.flatMap((p) => ("same" in p ? p.same : chosen(p.id) ? p.add : p.del)).join("\n");

// ---- 入れる場所 ----

/** text のある所のうち、near に一番近い位置。無ければ -1 */
function locateText(body: string, text: string, near: number): number {
  let best = -1;
  if (!text) return best;
  for (let at = body.indexOf(text); at >= 0; at = body.indexOf(text, at + 1)) if (best < 0 || Math.abs(at - near) < Math.abs(best - near)) best = at;
  return best;
}

/** 元の文章を置き換える。元の文章がもう無ければ null */
export function replaceText(body: string, text: string, near: number, next: string): string | null {
  const at = locateText(body, text, near);
  return at < 0 ? null : body.slice(0, at) + next + body.slice(at + text.length);
}

/** text のある行の下に、空行を挟んで足す。text が空か、もう無ければページの最後に */
export function insertBelow(body: string, text: string, near: number, add: string): string {
  const at = locateText(body, text, near);
  const line = at < 0 ? -1 : body.indexOf("\n", at + text.length);
  const head = (line < 0 ? body : body.slice(0, line)).trimEnd();
  const rest = line < 0 ? "" : body.slice(line).replace(/^\n+/, "");
  return `${head}${head ? "\n\n" : ""}${add}\n${rest ? `\n${rest}` : ""}`;
}
