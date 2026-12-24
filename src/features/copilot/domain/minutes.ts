import { readOkf } from "../../../../shared/okf";
import { fenceScanner } from "../../../note/fence";
import { escapeRe } from "../../../note/loose";
import { headingsOf } from "../../../note/headings";
import { LABEL } from "../../../note/nextPage";
import { fold } from "../../../note/normalize";
import { fullName, mentions, mentionText, ownerFinder } from "../../../note/people";
import { sectionOf } from "../../../note/section";
import { bareHeading, HEADING, itemText, kindOf, NONE, parseDecisions } from "../../decisions/domain/decisions";
import { splitRow } from "../../tables/domain/table";
import { dueOf, dueText, withDue, withoutDue } from "../../tasks/domain/due";
import { pageOwners, parseTasks, plainText, replaceLine } from "../../tasks/domain/tasks";

/**
 * 議事録の仕上げと、設計書のレビュー。文章を指示文と一緒に Copilot へ渡し、返ってきた項目（決定事項・未決事項・やること、
 * またはレビュー指摘）を、今の一覧（決定事項・やること）に載る書き方で本文へ足す。元の文章は消さない。
 */

export type Kind = "decided" | "open" | "task" | "finding";
type KindName = { kind: Kind; name: string };
export const MINUTES: KindName[] = [
  { kind: "decided", name: "決定事項" },
  { kind: "open", name: "未決事項" },
  { kind: "task", name: "やること" },
];
export const REVIEW: KindName[] = [{ kind: "finding", name: "レビュー指摘" }];
/** チェックの付く種類 */
const isTask = (kind: Kind) => kind === "task" || kind === "finding";

const TASK_HEAD = /^(?:やること|やる事|宿題|to-?do(?:リスト)?|タスク|アクション(?:アイテム|プラン)?|対応事項|次のアクション|ネクストアクション|action items?)$/i;
const FINDING_HEAD = /^(?:設計書?)?(?:レビュー)?(?:結果|指摘|指摘事項|の指摘)$/;
const kindOfHead = (heading: string): Kind | null =>
  kindOf(heading) ?? (TASK_HEAD.test(bareHeading(heading)) ? "task" : FINDING_HEAD.test(bareHeading(heading)) ? "finding" : null);

// ---- 渡す文 ----

const ASK = "次の会議メモから、決定事項・未決事項・やることを抜き出してください。";
const WEEK = "日月火水木金土";

/** Copilot に渡すメモ（先頭のメタデータと作成日時は除く） */
export const minutesSource = (body: string) => sectionOf(body) ?? "";

/** made はメモを書いた日。「来週の金曜」を日付に直す基準になる */
export function minutesPrompt(source: string, title: string, made: Date): string {
  return `${ASK}

守ること：
- メモに書いてあることだけを使い、推測で足さない。
- 決まったことは「決定事項」、まだ決まっていないことは「未決事項」、だれかがすることは「やること」に入れる。
- 1件を1行で、短く書く。
- やることの行の終わりに、担当が分かれば「@名前」（敬称なし）、期限が分かれば「〆月/日」を付ける。分からなければ何も付けない。
- 「来週の金曜」のような期限は日付に直す。メモを書いた日は${made.getFullYear()}年${made.getMonth() + 1}月${made.getDate()}日（${WEEK.charAt(made.getDay())}）。会議の日がメモにあれば、その日を基準にする。
- メモに「- [ ]」で書いてあるやることは、文を変えずに担当と期限だけを足す。「- [x]」は終わったことなので書かない。
- 無い項目には「- なし」と書く。
- 次の形のコードブロック1つだけで答える。前後の説明は書かない。

\`\`\`markdown
## 決定事項
- 内容

## 未決事項
- 内容

## やること
- [ ] 内容 @名前 〆12/25
\`\`\`

メモ（題名：${title.trim() || "無題"}）：

"""
${source}
"""`;
}

// ---- 設計書のレビュー ----

export const REVIEW_POINTS = `書かれていない前提や条件、あいまいな言葉
エラー・異常時の扱い
データの整合性、同時に操作した時の動き
件数やアクセスが増えた時の性能
権限、個人情報、セキュリティ
運用（監視・バックアップ・切り戻し）
章どうしの食い違い、用語の揺れ`;

/** points は確認の観点（1行に1つ）、terms は本文に出てくる用語とその意味 */
export function reviewPrompt(source: string, title: string, points: string, terms: { term: string; meaning: string }[]): string {
  const lines = points.split("\n").map((l) => l.replace(/^\s*[-*・]\s*/, "").trim()).filter(Boolean);
  return `次の設計書をレビューして、直した方がよい所を指摘してください。

確認の観点：
${lines.map((l) => `- ${l}`).join("\n")}

守ること：
- 設計書に書いてあることを根拠にし、推測だけの指摘はしない。
- 大事な順に、多くても15件。1件を1行で書く。
- どの見出しの話かを【】で書き、→ の後に直し方の案を書く。
- 指摘が無ければ「- なし」とだけ書く。
- 次の形のコードブロック1つだけで答える。前後の説明は書かない。

\`\`\`markdown
## レビュー指摘
- [ ] 【見出し】指摘 → 直し方の案
\`\`\`
${terms.length ? `\nこの設計書で使う用語：\n${terms.map((t) => `- ${t.term}：${t.meaning}`).join("\n")}\n` : ""}
設計書（題名：${title.trim() || "無題"}）：

"""
${source}
"""`;
}

// ---- 答えを読む ----

/** 本文に入れる1件。lines は行頭の記号も含む。before があれば、足すのではなくその行を書き換える */
export type Entry = { id: string; kind: Kind; lines: string[]; before?: string };
/** same は、すでに本文にあるので入れない件数 */
export type Plan = { entries: Entry[]; same: number };

type Item = { kind: Kind; text: string; subs: string[] };

const BULLET = /^(\s*)(?:[-*+•◦●○]\s*(?=\[)|[-*+•◦●○]\s+|\d+[.)．]\s+|・\s*|(?=[☐☑✅]))(?:\[([ xX])\]\s*|[☐☑✅]\s*)?(.*)$/;
const RULE = /^(?=.*-)(?=.*\|)[\s:|-]+$/;

/** 答えの中の項目。見出しの書き方（## ・ 太字 ・ 文字だけ）、コードブロックの有無、表は問わない。1種類だけなら、どの見出しの下でもその種類とみなす */
function readAnswer(answer: string, kinds: KindName[]): Item[] {
  const out: Item[] = [];
  const lines = answer.replace(/\r\n?/g, "\n").split("\n");
  const only = kinds.length === 1 ? (kinds[0]?.kind ?? null) : null;
  let kind: Kind | null = only;
  let base = 0;
  let last: Item | null = null;
  let columns: string[] = [];
  /** この見出しの下に箇条書きがあったか。あれば、地の文（結びの言葉など）は項目とみなさない */
  let listed = false;
  lines.forEach((raw, i) => {
    if (!raw.trim() || /^\s*(?:`{3,}|~{3,})/.test(raw)) return;
    const h = HEADING.exec(raw);
    const m = BULLET.exec(raw);
    const head = m && !h ? null : kindOfHead(h?.[2] ?? raw);
    if (h || head || (!m && LABEL.test(raw))) {
      kind = only ?? (kinds.some((k) => k.kind === head) ? head : null);
      last = null;
      columns = [];
      listed = false;
      return;
    }
    if (!kind || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) return;
    if (/^\s*\|/.test(raw)) {
      if (RULE.test(raw)) return;
      const cells = splitRow(raw);
      if (RULE.test(lines[i + 1] ?? "")) return void (columns = cells);
      listed = true;
      last = null;
      out.push({ kind, text: rowText(cells, columns), subs: [] });
      return;
    }
    const [, lead = "", check = "", rest = raw] = m ?? [];
    if (!m) {
      if (last && /^\s/.test(raw)) last.subs.push(raw.trim());
      else if (!listed && !only) out.push({ kind, text: raw.trim(), subs: [] });
      return;
    }
    if (!listed) base = lead.length;
    listed = true;
    if (lead.length > base && last) last.subs.push(rest.trim());
    else if (isTask(kind) && check.trim()) last = null;
    else out.push((last = { kind, text: rest.trim(), subs: [] }));
  });
  return out.filter((x) => !NONE.test(plainText(x.text)));
}

/** 表の1行を「内容（担当：佐藤、期限：12/25）」の形にする */
function rowText(cells: string[], columns: string[]) {
  const label = (c: string) => (/担当|owner/i.test(c) ? "担当" : /期限|締|納期|due/i.test(c) ? "期限" : /^(?:no\.?|#|番号)$/i.test(c.trim()) ? "" : null);
  const main: string[] = [];
  const extra: string[] = [];
  cells.forEach((cell, i) => {
    const l = label(columns[i] ?? "");
    if (l === null && cell) main.push(cell);
    else if (l && cell) extra.push(`${l}：${cell}`);
  });
  return main.join("　") + (extra.length ? `（${extra.join("、")}）` : "");
}

const UNKNOWN = "(?:未定|不明|未設定|なし|要確認|担当未定|-|―|—)";
const FIELD = /^(?:\*\*)?(?:担当者?|期限|締め?切り?|納期)(?:\*\*)?\s*[:：]/;
const OWNER = /(?:担当者?)\s*[:：]\s*[@＠]?([^\s、,／/|・（()）\]】〆]+(?:[ 　](?!期限|締|納期)\p{sc=Han}{1,4}(?=$|[\s、,／/|）)]))?)/u;
const NAME = "[\\p{sc=Han}\\p{sc=Katakana}ー々]+|[A-Za-z][\\w.-]*";
/** 「@名前」を探す式。知っている人は、ひらがなや記号の入った名前も最後まで読む */
function atNames(people: string[]) {
  const known = people.map((p) => mentionText(p).slice(1)).filter(Boolean).sort((a, b) => b.length - a.length);
  return new RegExp(`(?<![\\w.-])[@＠](${[...known.map((n) => escapeRe(n).replaceAll("\\-", "-")), NAME].join("|")})(?:さん|様|氏)?`, "gu");
}

/** 担当を「@名前」、期限を「〆12/25」にそろえる。このアプリの名前（佐藤太郎）が1人に決まれば、「佐藤」もその名前にする */
export function taskText(text: string, people: string[], now = new Date()): string {
  let s = text
    .replace(/\*\*(担当者?|期限|締め?切り?|納期)(\s*[:：])?\*\*/g, "$1$2")
    .replace(/納期(?=\s*[:：])/g, "期限")
    .replace(new RegExp(`(?:担当者?|期限|締め?切り?)\\s*[:：]\\s*[@＠]?${UNKNOWN}(?=$|[\\s、,／/|）)])|[@＠]${UNKNOWN}(?=$|\\s)|〆${UNKNOWN}(?=$|\\s)`, "g"), "");
  const owner = OWNER.exec(s)?.[1];
  if (owner) s = s.replace(OWNER, "");
  s = s.replace(atNames(people), (_, name: string) => mentionText(fullName(name, people)));
  const due = dueOf(s, now);
  if (due) s = s.slice(0, due.from) + s.slice(due.to).replace(/^\s*[（(][日月火水木金土][)）]/, "");
  s = s
    .replace(/[（([【][\s、,／/|]*[）)\]】]/g, "")
    .replace(/([（(])[\s、,／/|]+/g, "$1")
    .replace(/[\s、,／/|]+([）)])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/[\s、,／/|]+$/, "")
    .trim();
  const name = owner && fullName(owner.replace(/(?:さん|様|氏)$/, ""), people);
  if (name && !mentions(s, name, people)) s += ` ${mentionText(name)}`;
  return due ? `${s} ${dueText(due.at, now)}` : s;
}

/** 同じ項目かを比べる形。担当・期限・飾り・句読点の違いは無視する */
const keyWith = (at: RegExp) => (text: string) => fold(withoutDue(plainText(text)).replace(at, "")).replace(/[\s。、.,，．]+/g, "");

/** 答えを本文と比べ、足す物・書き換える物を決める */
export function planMinutes(body: string, answer: string, people: string[], now = new Date(), kinds = MINUTES): Plan {
  const at = atNames(people);
  const keyOf = keyWith(at);
  const entries: Entry[] = [];
  let same = 0;
  const inBody = { decided: new Set<string>(), open: new Set<string>() };
  for (const d of parseDecisions(body)) inBody[d.kind].add(keyOf(d.text));
  const tasks = new Map(parseTasks(body).map((t) => [keyOf(t.text), t.raw]));
  const finished = new Set(body.split("\n").flatMap((l) => (/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[[xX]\]\s/.test(l) ? [keyOf(itemText(l))] : [])));
  const owners = pageOwners(body, ownerFinder(people));
  const seen = new Set<string>();

  for (const item of readAnswer(answer, kinds)) {
    const { kind } = item;
    // 「担当」「期限」を字下げした行に分けて書いた物は、1行にまとめる
    const fields = isTask(kind) ? item.subs.filter((s) => FIELD.test(s)) : [];
    const subs = item.subs.filter((s) => !fields.includes(s)).map((s) => `  - ${s}`);
    const text = isTask(kind) ? taskText(item.text + (fields.length ? `（${fields.join("、")}）` : ""), people, now) : item.text;
    const key = keyOf(text);
    const id = `${kind}:${key}`;
    if (!key || seen.has(id)) continue;
    seen.add(id);
    if (kind === "decided" || kind === "open") {
      if (inBody[kind].has(key)) same++;
      else entries.push({ id, kind, lines: [`- ${text}`, ...subs] });
      continue;
    }
    const raw = tasks.get(key);
    if (raw === undefined) {
      if (finished.has(key)) same++;
      else entries.push({ id, kind, lines: [`- [ ] ${text}`, ...subs] });
      continue;
    }
    // もう書いてあるやることには、欠けている担当と期限だけを足す。人が書いた物は変えない
    const names = owners(raw).length ? [] : [...text.matchAll(at)].map((m) => m[0]);
    const due = dueOf(raw, now) ? null : dueOf(text, now);
    const named = [raw.trimEnd(), ...names].join(" ");
    const next = due ? withDue(named, due.at, now) : named;
    if (next === raw.trimEnd()) same++;
    else entries.push({ id, kind, lines: [next], before: raw });
  }
  return { entries, same };
}

// ---- 本文に入れる ----

type Head = { at: number; level: number; kind: Kind | null };
function headsOf(lines: string[], start: number): Head[] {
  const inFence = fenceScanner();
  return lines.flatMap((l, at) => {
    if (at < start || inFence(l)) return [];
    const h = HEADING.exec(l);
    return h || LABEL.test(l) ? [{ at, level: h?.[1]?.length ?? 7, kind: kindOfHead(h?.[2] ?? l) }] : [];
  });
}

/** 本文にその見出しがあるか（無ければ作る） */
export const hasSection = (body: string, kind: Kind) => headsOf(body.split("\n"), metaLines(body)).some((h) => h.kind === kind);
const metaLines = (body: string) => body.slice(0, readOkf(body)?.end ?? 0).split("\n").length - 1;

export function applyEntries(body: string, entries: Entry[]): string {
  let out = body;
  for (const e of entries) if (e.before !== undefined) out = replaceLine(out, 0, e.before, e.lines[0] ?? e.before) ?? out;
  for (const { kind, name } of [...MINUTES, ...REVIEW]) {
    const add = entries.filter((e) => e.kind === kind && e.before === undefined).flatMap((e) => e.lines);
    if (add.length) out = addUnder(out, kind, name, add);
  }
  return out;
}

/** 見出しの下の最後に足す。見出しが無ければ、ページの最後（決定事項は、未決事項の前）に作る */
function addUnder(body: string, kind: Kind, name: string, add: string[]): string {
  const lines = body.split("\n");
  const heads = headsOf(lines, metaLines(body));
  const head = heads.find((h) => h.kind === kind);
  if (!head) {
    const levels = headingsOf(body, 6).map((h) => h.level);
    const title = `${"#".repeat(!levels.length || levels.includes(2) ? 2 : Math.min(...levels))} ${name}`;
    const open = kind === "decided" ? heads.find((h) => h.kind === "open") : undefined;
    if (!open) return `${body.trimEnd()}${body.trim() ? "\n\n" : ""}${title}\n\n${add.join("\n")}\n`;
    lines.splice(open.at, 0, title, "", ...add, "");
    return lines.join("\n");
  }
  const end = heads.find((h) => h.at > head.at && (h.level <= head.level || h.kind))?.at ?? lines.length;
  let at = end;
  while (at > head.at + 1 && !lines[at - 1]?.trim()) at--;
  const last = lines[at - 1] ?? "";
  // 「なし」や、ひな形の空の項目は置き換える
  const blank = at - 1 > head.at && NONE.test(plainText(itemText(last)));
  const list = blank || (at - 1 > head.at && /^\s*(?:[-*+]|\d+[.)])\s|^\s+\S/.test(last));
  const next = [...(list ? [] : [""]), ...add, ...(at < lines.length && lines[at]?.trim() ? [""] : [])];
  lines.splice(blank ? at - 1 : at, blank ? 1 : 0, ...next);
  return lines.join("\n");
}
