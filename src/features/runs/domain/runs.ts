import { okfText, readOkf } from "../../../../shared/okf";
import { fenceScanner } from "../../../note/fence";
import { isBlankNote, stampOf } from "../../../note/newNote";
import { nameOnly } from "../../../note/people";
import { setTask, type Task } from "../../tasks/domain/tasks";

/**
 * 手順書の「実行」。チェックを全部外した写しを作り、写しの中でチェックを付けた行に、付けた人と時刻を書き足す。
 * 写しかどうかは本文の先頭のページ情報（type: 作業記録）で見分け、元の手順書は resource に書く。
 */
const RUN_TYPE = "作業記録";
const CHECK = /^(\s*(?:>\s?)*(?:[-*+]|\d+[.)])\s+\[)[xX ](\]\s)/;
const DONE = /^\s*(?:>\s?)*(?:[-*+]|\d+[.)])\s+\[[xX]\]\s/;
const STAMP = / ✓ \S[^✓]* \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

export const isRun = (body: string) => body.startsWith("---") && okfText(readOkf(body), "type") === RUN_TYPE;
/** 実行の元になった手順書の ID。作業記録でなければ null */
export const runSource = (body: string) => (isRun(body) ? (/^\/p\/(\w+)/.exec(okfText(readOkf(body), "resource"))?.[1] ?? null) : null);

const unstamp = (line: string) => line.replace(STAMP, "");
/** 付けた・外した後の行に、印を足す・消す */
export const stampLine = (line: string, me: string, now = new Date()) => (DONE.test(line) ? `${unstamp(line)} ✓ ${nameOnly(me)} ${stampOf(now)}` : unstamp(line));

/** チェックのある手順か（「この手順を実行する」を出すか） */
export function hasSteps(body: string) {
  const inFence = fenceScanner();
  return /\[[ xX]\]/.test(body) && body.split("\n").some((l) => !inFence(l) && CHECK.test(l));
}

export function newRun(page: { id: string; title: string; body: string }, me: string, now = new Date()) {
  const inFence = fenceScanner();
  const lines = page.body
    .slice(readOkf(page.body)?.end ?? 0)
    .split("\n")
    .map((l) => (!inFence(l) && CHECK.test(l) ? unstamp(l).replace(CHECK, "$1 $2") : l));
  if (lines[0]?.trim() && isBlankNote(lines[0])) lines.shift();
  while (lines.length && !lines[0].trim()) lines.shift();
  const title = page.title.trim() || "無題";
  const at = stampOf(now);
  const head = ["---", `type: ${RUN_TYPE}`, `resource: /p/${page.id}`, "---", `手順書：[${title.replace(/[[\]]/g, "")}](/p/${page.id})`, `開始：${at} ${nameOnly(me)}`, ""];
  return { title: `${title}（実行 ${at.slice(0, 10)}）`, body: [...head, ...lines].join("\n") };
}

/** 「やること」の一覧から作業記録のチェックを付け外しする。外す時は、足した印ごと元の行に戻す */
export function setRunTask(body: string, task: Pick<Task, "line" | "raw">, done: boolean, me: string, now = new Date()): string | null {
  if (!isRun(body)) return setTask(body, task, done);
  if (done) {
    const next = setTask(body, task, true);
    if (next === null) return null;
    const before = body.split("\n");
    return next.split("\n").map((l, i) => (l === before[i] ? l : stampLine(l, me, now))).join("\n");
  }
  const checked = task.raw.replace("[ ]", "[x]");
  const lines = body.split("\n").map((l) => (unstamp(l) === checked ? checked : l));
  return setTask(lines.join("\n"), task, false);
}
