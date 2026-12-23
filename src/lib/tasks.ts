import type { Page } from "../../shared/types";
import { withoutDue } from "./due";
import { mentions, sameName } from "./people";

/** 本文の未完了チェック（- [ ]）。line は 0 始まりの行番号、raw はその行そのもの */
export type Task = { line: number; raw: string; text: string };

const TASK = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[ \]\s+(\S.*)$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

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
  let fence = "";
  body.split("\n").forEach((raw, line) => {
    const f = FENCE.exec(raw)?.[1];
    if (f) {
      if (!fence) fence = f;
      else if (f[0] === fence[0] && f.length >= fence.length) fence = "";
      return;
    }
    if (fence) return;
    const m = TASK.exec(raw);
    if (m) out.push({ line, raw, text: plainText(m[1]) || m[1] });
  });
  return out;
}

// ページは変わるたびに新しいオブジェクトになるので、変わったページだけ読み直せば済む
const cache = new WeakMap<Page, Task[]>();
export function tasksOf(page: Page): Task[] {
  let t = cache.get(page);
  if (!t) cache.set(page, (t = parseTasks(page.body)));
  return t;
}

/** 自分の分か。@名前 のほか、Teams の議事録の宿題（末尾の「（担当者名）」）も拾う */
export function isMyTask(raw: string, me: string, people: Iterable<string>) {
  if (!me) return false;
  // 「送る（佐藤）〆12/25」のように後ろに期限が付いていても担当者とみなす
  const owner = /[（(]([^（()）]+)[)）]\s*$/.exec(withoutDue(raw))?.[1];
  return (!!owner && sameName(owner, me)) || mentions(raw, me, people);
}

/**
 * 1行のチェックを付け外しした本文を返す。その間に行がずれていたら、同じ中身の一番近い行を探す。
 * 見つからなければ null（ほかの人が書き換えた）。
 */
export function setTask(body: string, task: Pick<Task, "line" | "raw">, done: boolean): string | null {
  const from = done ? task.raw : checkedLine(task.raw);
  const to = done ? checkedLine(task.raw) : task.raw;
  const lines = body.split("\n");
  let at = -1;
  lines.forEach((l, i) => {
    if (l === from && (at < 0 || Math.abs(i - task.line) < Math.abs(at - task.line))) at = i;
  });
  if (at < 0) return null;
  lines[at] = to;
  return lines.join("\n");
}
const checkedLine = (raw: string) => raw.replace("[ ]", "[x]");
