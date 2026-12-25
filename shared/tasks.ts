import type { Page } from "./types.ts";
import { withoutDue } from "./due.ts";
import { okfText, readOkf } from "./okf.ts";
import { fenceScanner } from "./fence.ts";
import { mentions, type ownerFinder, sameName } from "./people.ts";

/** 本文の未完了チェック（- [ ]）。line は 0 始まりの行番号、raw はその行そのもの */
export type Task = { line: number; raw: string; text: string };

const TASK = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[ \]\s+(\S.*)$/;

/** 表示用に、リンク・強調などの記号を外す */
export const plainText = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|~~|`)/g, "")
    .trim();

export function parseTasks(body: string): Task[] {
  if (!body.includes("[ ]")) return [];
  const out: Task[] = [];
  const inFence = fenceScanner();
  body.split("\n").forEach((raw, line) => {
    if (inFence(raw)) return;
    const [, text] = TASK.exec(raw) ?? [];
    if (text !== undefined) out.push({ line, raw, text: plainText(text) || text });
  });
  return out;
}

/** このワークスペースのページはテンプレート。中のチェックは「やること」に数えない */
export const TEMPLATE_FOLDER = "テンプレート";

/** 手順書を実行した写し（作業記録）の、ページ情報の種類 */
export const RUN_TYPE = "作業記録";
export const isRun = (body: string) => body.startsWith("---") && okfText(readOkf(body), "type") === RUN_TYPE;
/** 実行の元になった手順書の ID。作業記録でなければ null */
export const runSource = (body: string) => (isRun(body) ? (/^\/p\/(\w+)/.exec(okfText(readOkf(body), "resource"))?.[1] ?? null) : null);

const sourceCache = new WeakMap<Page, string | null>();
function sourceOf(page: Page) {
  let s = sourceCache.get(page);
  if (s === undefined) sourceCache.set(page, (s = runSource(page.body)));
  return s;
}
/** やることを集めるページ。テンプレートと、作業記録の元になった手順書（記録の方に同じ手順がある）は除く */
export function taskPages(pages: Iterable<Page>): Page[] {
  const all = [...pages];
  const sources = new Set(all.map(sourceOf));
  return all.filter((p) => p.folder !== TEMPLATE_FOLDER && !sources.has(p.id));
}

// ページは変わるたびに新しいオブジェクトになるので、変わったページだけ読み直せば済む
const cache = new WeakMap<Page, Task[]>();
export function tasksOf(page: Page): Task[] {
  let t = cache.get(page);
  if (!t) cache.set(page, (t = parseTasks(page.body)));
  return t;
}

/** 末尾の「（担当者名）」。「送る（佐藤）〆12/25」のように後ろに期限が付いていてもよい */
const tailName = (raw: string) => /[（(]([^（()）]+)[)）]\s*$/.exec(withoutDue(raw))?.[1];

/** 自分の分か。@名前 のほか、Teams の議事録の宿題（末尾の「（担当者名）」）も拾う */
export function isMyTask(raw: string, me: string, people: Iterable<string>) {
  if (!me) return false;
  const owner = tailName(raw);
  return (!!owner && sameName(owner, me)) || mentions(raw, me, people);
}

/** 参加者を書いた所（「参加者：佐藤、田中」や「## 参加者」の下）。その中の名前なら、末尾の「（田中）」を人とみなせる */
const ATTENDEES = /^.*(?:参加|出席).*(?:\n(?!\s*#).*){0,20}/gm;

/** ページのやることの担当者を、行ごとに返す関数を作る（find は ownerFinder の結果） */
export function pageOwners(body: string, find: ReturnType<typeof ownerFinder>) {
  let listed: string | undefined;
  return (raw: string): string[] => {
    const name = tailName(raw);
    if (!name) return /[@＠]/.test(raw) ? find(raw) : [];
    // 「## 宿題」のあるページは、Teams の議事録の形（末尾がいつも担当者名）
    listed ??= /^## 宿題$/m.test(body) ? body : (body.match(ATTENDEES) ?? []).filter((s) => !TASK.test(s)).join("\n");
    return find(raw, { name, trusted: listed.includes(name) });
  };
}

/**
 * 1行のチェックを付け外しした本文を返す。その間に行がずれていたら、同じ中身の一番近い行を探す。
 * 見つからなければ null（ほかの人が書き換えた）。
 */
export function setTask(body: string, task: Pick<Task, "line" | "raw">, done: boolean): string | null {
  return replaceLine(body, task.line, done ? task.raw : checkedLine(task.raw), done ? checkedLine(task.raw) : task.raw);
}

/** from と同じ中身の、line（0 始まり）に一番近い行を to に置き換える。無ければ null */
export function replaceLine(body: string, line: number, from: string, to: string): string | null {
  const lines = body.split("\n");
  let at = -1;
  lines.forEach((l, i) => {
    if (l === from && (at < 0 || Math.abs(i - line) < Math.abs(at - line))) at = i;
  });
  if (at < 0) return null;
  lines[at] = to;
  return lines.join("\n");
}

/** ページの最後にやることを1つ足す。最後がチェックリストなら、その続きにする */
export function appendTask(body: string, text: string) {
  const end = body.trimEnd();
  const last = end.slice(end.lastIndexOf("\n") + 1);
  return `${end}${!end ? "" : CHECK.test(last) ? "\n" : "\n\n"}- [ ] ${text.replace(/\s+/g, " ").trim()}\n`;
}

const QUOTE = /^\s*(?:>\s?)+/;
const CHECK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/;
const LIST_LINE = /^\s*(?:[-*+]|\d+[.)])\s|^\s+\S/;

/** first は最初のチェックの行、to は箇条書きの最後の行（どちらも 0 始まり） */
export type ListProgress = { first: number; to: number; done: number; total: number };

/**
 * line（0 始まり）のある箇条書き全体（入れ子も含む）で、チェックがいくつ済んだか。箇条書きの外なら null。
 * 打鍵のたびに呼ばれるので、本文全体ではなくその箇条書きの行だけを読む。
 */
export function listProgress(at: (line: number) => string, count: number, line: number): ListProgress | null {
  const text = (i: number) => at(i).replace(QUOTE, "");
  if (line < 0 || line >= count || !LIST_LINE.test(text(line))) return null;
  // 項目の間の空行はリストの続き。空行の先がリストでなければそこで終わり
  const edge = (step: 1 | -1) => {
    let last = line;
    for (let i = line + step; i >= 0 && i < count; i += step) {
      const l = text(i);
      if (LIST_LINE.test(l)) last = i;
      else if (l.trim()) break;
    }
    return last;
  };
  const to = edge(1);
  const p: ListProgress = { first: -1, to, done: 0, total: 0 };
  const inFence = fenceScanner();
  for (let i = edge(-1); i <= to; i++) {
    const l = text(i);
    // 項目の中のコードブロックに書いた [ ] は数えない
    const mark = inFence(l) ? undefined : CHECK.exec(l)?.[1];
    if (!mark) continue;
    if (p.first < 0) p.first = i;
    p.total++;
    if (mark !== " ") p.done++;
  }
  return p;
}

/** line（0 始まり）のある箇条書きのチェックが、これで全部済んだか。1つだけのチェックは「全部」と数えない */
export function listDone(body: string, line: number): boolean {
  const lines = body.split("\n");
  const p = listProgress((i) => lines[i] ?? "", lines.length, line);
  return !!p && p.total > 1 && p.done === p.total;
}
const checkedLine = (raw: string) => raw.replace("[ ]", "[x]");
