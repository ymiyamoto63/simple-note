import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { fold, fuzzyScore } from "../../../note/normalize";

/** Mermaid の図のひな形。word は Mermaid での図の種類の名前。「|」の位置にカーソルを置く */
export type Diagram = { label: string; keys: string; word: string; code: string };

export const DIAGRAMS: Diagram[] = [
  {
    label: "フローチャート",
    keys: "flowchart flow ふろー 流れ図 業務フロー",
    word: "flowchart",
    code: `flowchart TD
  A[|受付] --> B{内容に不備?}
  B -- はい --> C[差し戻し]
  C --> A
  B -- いいえ --> D[登録]`,
  },
  {
    label: "ER図",
    keys: "er erdiagram いーあーる データベース テーブル設計 db",
    word: "erDiagram",
    code: `erDiagram
  |顧客 ||--o{ 受注 : "発注する"
  受注 ||--|{ 受注明細 : "含む"
  顧客 {
    int 顧客ID PK
    string 顧客名
  }
  受注 {
    int 受注ID PK
    int 顧客ID FK
    date 受注日
  }
  受注明細 {
    int 受注ID PK, FK
    int 行番号 PK
    int 数量
  }`,
  },
  {
    label: "アーキテクチャ図",
    keys: "architecture system infra あーきてくちゃ こうせいず 構成図 システム構成図 インフラ",
    word: "flowchart",
    code: `flowchart LR
  user([|利用者]) --> web
  subgraph server[本番環境]
    web[Webサーバー] --> api[APIサーバー]
    api --> db[(データベース)]
  end
  api -. 夜間連携 .-> ext[外部システム]`,
  },
  {
    label: "シーケンス図",
    keys: "sequence しーけんす 処理の順番 api",
    word: "sequenceDiagram",
    code: `sequenceDiagram
  actor 利用者
  participant 画面
  participant API
  利用者->>画面: |ログイン
  画面->>API: 認証を要求
  API-->>画面: 結果を返す
  画面-->>利用者: トップ画面を表示`,
  },
  {
    label: "状態遷移図",
    keys: "state じょうたい 状態 ステータス",
    word: "stateDiagram-v2",
    code: `stateDiagram-v2
  [*] --> 未着手
  未着手 --> 作業中 : |着手
  作業中 --> レビュー : 提出
  レビュー --> 作業中 : 差し戻し
  レビュー --> 完了 : 承認
  完了 --> [*]`,
  },
  {
    label: "ガントチャート",
    keys: "gantt がんと 工程表 スケジュール",
    word: "gantt",
    code: `gantt
  dateFormat YYYY-MM-DD
  axisFormat %m/%d
  excludes weekends
  section 設計
  |要件定義 :a1, {{今日}}, 5d
  基本設計 :a2, after a1, 10d
  設計レビュー :milestone, m1, after a2, 0d
  section 開発
  実装 :b1, after a2, 15d
  リリース :milestone, m2, after b1, 0d`,
  },
];

/** ひな形の中身と、その中でのカーソルの位置。ER図の「||--o{」と紛れないよう、最初の「|」だけを印とみなす */
export function diagramCode(d: Diagram, now = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  const code = d.code.replace("{{今日}}", `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`);
  const cursor = code.indexOf("|");
  return { text: code.slice(0, cursor) + code.slice(cursor + 1), cursor };
}

const score = (q: string, d: Diagram) => Math.max(fuzzyScore(q, fold(d.label)), fuzzyScore(q, fold(d.keys)));
export const findDiagrams = (q: string) =>
  DIAGRAMS.map((d) => ({ d, s: q ? score(q, d) : 1 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);

/** 空の ```mermaid の中で、図の種類を選ぶ補完。何も打っていない時は、開かれた時（/図 の直後）だけ出す */
export function diagramSource(ctx: CompletionContext): CompletionResult | null {
  const { doc } = ctx.state;
  const line = doc.lineAt(ctx.pos);
  if (line.number < 2 || line.number >= doc.lines) return null;
  if (!/^\s*```mermaid\s*$/i.test(doc.line(line.number - 1).text) || !/^\s*```\s*$/.test(doc.line(line.number + 1).text)) return null;
  const raw = line.text.trim();
  if ((!raw && !ctx.explicit) || /\s/.test(raw) || ctx.pos !== line.to) return null;
  // Mermaid の書き方を知っていて種類の名前を打ち切った人の Enter は、ひな形に置き換えない
  if (DIAGRAMS.some((d) => d.word === raw)) return null;
  const options = findDiagrams(fold(raw)).map(
    ({ d }, i): Completion => ({
      label: d.label,
      type: "diagram",
      boost: -i,
      apply: (view: EditorView, _c, from, to) => {
        const { text, cursor } = diagramCode(d);
        view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + cursor }, userEvent: "input.complete" });
      },
    }),
  );
  return options.length ? { from: line.from, filter: false, options } : null;
}
