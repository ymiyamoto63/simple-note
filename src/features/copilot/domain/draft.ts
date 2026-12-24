import { diagramCode, DIAGRAMS } from "../../diagrams/domain/diagrams";
import { readSchedule, scheduleColumns, scheduleTable } from "../../schedule/domain/schedule";
import { splitRow } from "../../tables/domain/table";
import { diagramOf, tableOf } from "./answer";

/** 図と予定表（WBS）の下書き。ノートがそのまま表示できる書き方の見本を添えて頼む */

export const WBS = "予定表（WBS）";
export const DRAFT_KINDS = [...DIAGRAMS.map((d) => d.label), WBS];

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function draftPrompt(kind: string, source: string, title: string, note: string, now = new Date()): string {
  const d = DIAGRAMS.find((x) => x.label === kind);
  const rules = d
    ? [
        "Mermaid の記法で書く。書き方は下の見本に合わせる。",
        "名前は資料の言葉を使い、日本語で書く。かっこや記号の入る名前は \" で囲む。",
        "資料に無い物は足さない。多すぎる時は、大事な物を20個くらいまでに絞る。",
        "色や見た目の指定（style・classDef・click）は書かない。",
        "```mermaid のコードブロック1つだけで答える。前後の説明は書かない。",
      ]
    : [
        "下の見本と同じ列の Markdown の表にする。",
        "No は 1、1.1 のように番号で入れ子にする。まとめの行（1、2）は、担当・開始・終了・進捗を空にする。",
        "日付は YYYY-MM-DD。開始か終了の片方だけを書いた行は、節目（マイルストーン）になる。",
        `今日は${day(now)}。土日と日本の祝日には、作業の開始と終了を置かない。`,
        "担当は資料に書いてある人だけを入れ、分からなければ空にする。",
        "```markdown のコードブロック1つだけで答える。前後の説明は書かない。",
      ];
  const sample = d ? `\`\`\`mermaid\n${diagramCode(d, now).text}\n\`\`\`` : `\`\`\`markdown\n${scheduleTable(now)}\n\`\`\``;
  return `次の資料から、${d ? `「${kind}」の図` : "作業の予定表（WBS）"}を作ってください。
${note.trim() ? `\n作りたい物：${note.trim()}\n` : ""}
守ること：
${rules.map((r) => `- ${r}`).join("\n")}

見本（書き方だけの参考。中身は使わない）：

${sample}

資料（題名：${title.trim() || "無題"}）：

"""
${source || "（なし。「作りたい物」に書いたことから作る）"}
"""`;
}

export type Draft = { text: string; /** 図の中身 */ code: string | null; /** 予定表で日付を読めなかった行の数 */ bad: number };

/** 答えから、本文に入れる図か表を取り出す。無ければ null */
export function readDraft(kind: string, answer: string, now = new Date()): Draft | null {
  if (kind !== WBS) {
    const code = diagramOf(answer);
    return code ? { text: `\`\`\`mermaid\n${code}\n\`\`\``, code, bad: 0 } : null;
  }
  const text = tableOf(answer);
  if (!text) return null;
  const [head = [], , ...rows] = text.split("\n").map(splitRow);
  const columns = scheduleColumns(head);
  const s = columns && readSchedule(rows, columns, now);
  return s && { text, code: null, bad: s.rows.filter((r) => r.bad).length };
}
