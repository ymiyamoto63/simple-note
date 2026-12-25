import { headingsOf } from "../../../note/headings";
import { finder } from "../../../note/loose";
import { searchFold } from "../../../../shared/normalize";
import { sectionOf } from "../../../note/section";

/**
 * Copilot に渡す材料を選ぶ。一度に貼れる量には限りがあるので、質問の言葉のある所を優先して、決めた字数に収める。
 */

/** Copilot に渡すページの本文（先頭のメタデータと作成日時は除く） */
export const sourceOf = (body: string) => sectionOf(body) ?? "";

export type Word = { text: string; weight: number };

const WORD = /\p{sc=Han}[ちいけきりえせめみ]\p{sc=Han}[わいせりみけぎえしも]{0,2}(?!\p{sc=Han})|[\p{sc=Han}々]{2,}|[ァ-ヺー]{2,}|[A-Za-z0-9][\w.-]+/gu;
/** 質問の言い回しに出るだけで、ページを見分ける役に立たない言葉 */
const WEAK = /^(?:方法|場合|理由|状況|内容|一覧|情報|現在|最新|最近|今回|前回|今日|昨日|誰|何時|教|確認|必要|ノート|ページ|こと)$/;

/** 検索欄に打った物が、探す言葉ではなく質問の文か */
export const isQuestion = (text: string) => text.length >= 5 && /[?？]$|(?:ですか|ますか|とは|教えて|のは|だっけ|どう|いつ|どこ|誰|だれ|なぜ|何)[。]?$/.test(text);

/** 質問の文から、探す言葉を取り出す。長い漢字の続き（障害対応手順）は、2字ずつでも弱く探す */
export function wordsOf(question: string): Word[] {
  const out = new Map<string, Word>();
  const add = (text: string, weight: number) => {
    const key = searchFold(text);
    const w = WEAK.test(text) ? weight * 0.2 : weight;
    if (w > (out.get(key)?.weight ?? 0)) out.set(key, { text, weight: w });
  };
  for (const [w] of question.normalize("NFKC").matchAll(WORD)) {
    add(w, 1);
    if (/^\p{sc=Han}{4,}$/u.test(w)) for (let i = 0; i + 2 <= w.length; i += 2) add(w.slice(i, i + 2), 0.4);
  }
  return [...out.values()].slice(0, 12);
}

/** 言葉ごとの検索結果を合わせて、関係しそうな順に並べる。珍しい言葉と、題名にある言葉を重く見る */
export function rank(words: Word[], found: { id: string; score: number }[][], pages: { id: string; title: string }[]): string[] {
  const scores = new Map<string, number>();
  const titles = pages.map((p) => ({ id: p.id, title: searchFold(p.title) }));
  words.forEach((w, i) => {
    const hits = new Map((found[i] ?? []).map((h) => [h.id, Math.log2(1 + h.score) / 4]));
    const find = finder(w.text);
    for (const t of titles) if (find?.(t.title, 0)) hits.set(t.id, (hits.get(t.id) ?? 0) + 2);
    const rare = Math.log(1 + pages.length / Math.max(1, hits.size));
    for (const [id, s] of hits) scores.set(id, (scores.get(id) ?? 0) + s * w.weight * rare);
  });
  const known = new Set(pages.map((p) => p.id));
  return [...scores].filter(([id]) => known.has(id)).sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

const CHUNK = 500;
type Chunk = { text: string; head: string; hits: number };

/** 見出しと行の切れ目で、500字くらいずつに分ける */
function chunksOf(text: string, words: Word[]): Chunk[] {
  const heads = new Map(headingsOf(text, 6).map((h) => [h.line - 1, h]));
  const finders = words.flatMap((w) => {
    const find = finder(w.text);
    return find ? [{ find, weight: w.weight }] : [];
  });
  const out: Chunk[] = [];
  let lines: string[] = [];
  let size = 0;
  let head = "";
  const push = () => {
    const t = lines.join("\n").trim();
    const folded = searchFold(t);
    if (t) out.push({ text: t, head, hits: finders.reduce((n, f) => n + (f.find(folded, 0) ? f.weight : 0), 0) });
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
/** ページの中身を max 字までにする。言葉のある所を優先し、順番は変えない */
export function excerpt(body: string, words: Word[], max: number): { text: string; whole: boolean } {
  const text = sourceOf(body);
  if (text.length <= max) return { text, whole: true };
  const chunks = chunksOf(text, words);
  const chosen = new Set<number>();
  let left = max;
  for (const { c, i } of chunks.map((c, i) => ({ c, i })).sort((a, b) => b.c.hits - a.c.hits || a.i - b.i)) {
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
export function pack<P extends { body: string }>(pages: P[], words: Word[], budget: number): Material<P>[] {
  const out: Material<P>[] = [];
  let left = budget;
  pages.forEach((page, i) => {
    const max = i === pages.length - 1 ? left : Math.min(left, Math.max(1500, Math.floor(budget / 3)));
    if (max < 200) return;
    const e = excerpt(page.body, words, max);
    if (!e.text || e.text === CUT) return;
    out.push({ page, ...e });
    left -= e.text.length;
  });
  return out;
}

export type Source = { title: string; url: string; updated: string; text: string };
const materialText = (list: Source[]) => list.map((m, i) => `### 資料${i + 1}：${m.title}\nリンク：${m.url}\n更新：${m.updated}\n\n${m.text}`).join("\n\n");

export function askPrompt(question: string, materials: Source[]): string {
  return `次の質問に、下の資料だけを根拠にして答えてください。

質問：${question.trim()}

守ること：
- はじめに結論を1〜2文で書き、必要なら箇条書きで補う。
- 根拠にした資料を、文の後ろに [題名](リンク) の形で付ける。リンクは資料に書いてある物をそのまま使う。
- 資料に書いていないことは推測で答えず、「資料には書いてありません」と答える。
- 資料どうしが食い違う時は、両方を挙げて、更新の新しい方がどちらかを書く。

資料（社内ノートの抜粋。（中略）は省いた所）：

${materialText(materials)}`;
}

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
