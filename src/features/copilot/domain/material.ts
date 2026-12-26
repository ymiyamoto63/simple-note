import { headingsOf } from "../../../note/headings";
import { sectionOf } from "../../../note/section";

/**
 * Copilot に渡す材料を選ぶ。一度に貼れる量には限りがあるので、決めた字数に収める。
 */

/** Copilot に渡すページの本文（先頭のメタデータと作成日時は除く） */
export const sourceOf = (body: string) => sectionOf(body) ?? "";

const CHUNK = 500;
type Chunk = { text: string; head: string };

/** 見出しと行の切れ目で、500字くらいずつに分ける */
function chunksOf(text: string): Chunk[] {
  const heads = new Map(headingsOf(text, 6).map((h) => [h.line - 1, h]));
  const out: Chunk[] = [];
  let lines: string[] = [];
  let size = 0;
  let head = "";
  const push = () => {
    const t = lines.join("\n").trim();
    if (t) out.push({ text: t, head });
    lines = [];
    size = 0;
  };
  text.split("\n").forEach((line, i) => {
    if (heads.has(i) || size + line.length > CHUNK) push();
    if (heads.has(i)) head = line.trim();
    // 1行がとても長い時（貼り付けたログなど）も、切って数える
    for (let at = 0; at === 0 || at < line.length; at += CHUNK) {
      if (at) push();
      lines.push(line.slice(at, at + CHUNK));
    }
    size += line.length % CHUNK;
  });
  push();
  return out;
}

const CUT = "（中略）";
/** ページの中身を、上から max 字までにする */
export function excerpt(body: string, max: number): { text: string; whole: boolean } {
  const text = sourceOf(body);
  if (text.length <= max) return { text, whole: true };
  const chunks = chunksOf(text);
  const chosen = new Set<number>();
  let left = max;
  for (const [i, c] of chunks.entries()) {
    // 見出しと（中略）の分も数える
    const cost = c.text.length + c.head.length + CUT.length + 4;
    if (cost > left) continue;
    chosen.add(i);
    left -= cost;
  }
  const out: string[] = [];
  chunks.forEach((c, i) => {
    if (!chosen.has(i)) return void (out.at(-1) !== CUT && out.push(CUT));
    if (c.head && !c.text.startsWith(c.head) && !chosen.has(i - 1)) out.push(c.head);
    out.push(c.text);
  });
  return { text: out.join("\n\n"), whole: false };
}

export type Material<P> = { page: P; text: string; whole: boolean };
/** ページを順に、全部で budget 字まで詰める。1ページで使い切らないよう、1ページは 1/3 まで */
export function pack<P extends { body: string }>(pages: P[], budget: number): Material<P>[] {
  const out: Material<P>[] = [];
  let left = budget;
  pages.forEach((page, i) => {
    const max = i === pages.length - 1 ? left : Math.min(left, Math.max(1500, Math.floor(budget / 3)));
    if (max < 200) return;
    const e = excerpt(page.body, max);
    if (!e.text || e.text === CUT) return;
    out.push({ page, ...e });
    left -= e.text.length;
  });
  return out;
}

export type Source = { title: string; url: string; updated: string; text: string };
const materialText = (list: Source[]) => list.map((m, i) => `### 資料${i + 1}：${m.title}\nリンク：${m.url}\n更新：${m.updated}\n\n${m.text}`).join("\n\n");

export type DigestForm = "weekly" | "handover";
export const DIGEST_FORMS: { form: DigestForm; name: string; days: number; ask: string }[] = [
  { form: "weekly", name: "週報", days: 7, ask: "## 今週の動き\n（主な進み具合を3〜5行）\n\n## 決まったこと\n\n## 遅れ・困っていること\n（期限切れのやること、未決で止まっていること）\n\n## 来週の予定" },
  { form: "handover", name: "引き継ぎ", days: 30, ask: "## 概要と今の状況\n（初めて読む人に向けて3〜5行）\n\n## 決まったこと\n\n## まだ決まっていないこと\n\n## 残っている作業\n（期限の近い順。担当も書く）\n\n## 気を付けること\n\n## まず読むページ" },
];

type Listed = { text: string; page: string };
const MAX_LIST = 60;
const list = (items: Listed[]) =>
  items.length ? items.slice(0, MAX_LIST).map((x) => `- ${x.text}（${x.page}）`).join("\n") + (items.length > MAX_LIST ? `\n- ほか${items.length - MAX_LIST}件` : "") : "- なし";

export function digestPrompt(d: { workspace: string; form: DigestForm; days: number; today: Date; late: Listed[]; tasks: Listed[]; open: Listed[]; decided: Listed[]; materials: Source[] }): string {
  const f = DIGEST_FORMS.find((x) => x.form === d.form);
  return `社内ノートの「${d.workspace}」の資料から、${f?.name ?? "まとめ"}を書いてください。

守ること：
- 下の資料に書いてあることだけを使い、推測で足さない。無い項目には「- なし」と書く。
- 同じ話はまとめ、大事な順に書く。
- 元になった資料があれば、文の後ろに [題名](リンク) の形で付ける。リンクは資料に書いてある物をそのまま使う。
- 今日は${d.today.getFullYear()}年${d.today.getMonth() + 1}月${d.today.getDate()}日。
- 次の見出しで、Markdown で書く。前後の説明は書かない。

${f?.ask ?? ""}

期限切れのやること：
${list(d.late)}

残っているやること：
${list(d.tasks)}

未決事項：
${list(d.open)}

決まったこと（この${d.days}日に更新したページから）：
${list(d.decided)}

この${d.days}日に更新したページの今の内容（（中略）は省いた所）：

${materialText(d.materials) || "- なし"}`;
}
