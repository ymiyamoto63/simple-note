import { evmTables } from "../../evm/domain/timesheet";

/** ページの中で始める、Copilot との受け渡し。ページの … と本文の右クリックに同じ物を並べる */
export type PanelKind = "minutes" | "review" | "draft" | "answer" | "judge";
const PANELS: { kind: PanelKind; label: string; keys: string; title: string }[] = [
  { kind: "minutes", label: "議事録を仕上げる", keys: "copilot minutes ぎじろく 決定事項 宿題 AI 会議", title: "走り書きから、決定事項・未決事項・やることを取り出して、このページに足します" },
  { kind: "review", label: "設計書をレビューする", keys: "copilot review れびゅー レビュー せっけい AI 指摘", title: "確認の観点と用語を添えて渡し、指摘をやることとして、このページに足します" },
  { kind: "draft", label: "図・WBSを下書きする", keys: "copilot diagram ず WBS mermaid 予定表 AI 図を作る", title: "書いてあることから、図や予定表の下書きを作って、このページに足します" },
  { kind: "answer", label: "答えを取り込む", keys: "copilot こたえ 取り込む 差分 AI", title: "Copilot が直した文章を貼り、元の文章との違いを見て、入れる所だけ選びます" },
  { kind: "judge", label: "工数管理表を評価する", keys: "copilot EVM 評価 ひょうか 青 黄 赤 信号 SPI CPI 工数 AI", title: "SPI や CPI などの指標を、青・黄・赤と理由で評価してもらい、表の下に残します" },
];
/** その本文で始められる物。評価は、工数管理表のあるページだけ */
export const panelsFor = (body: string) => PANELS.filter((p) => p.kind !== "judge" || (body.includes("工数") && evmTables(body).length > 0));
/** 評価する工数管理表。ページの中の何番目かと、選んでいる基準日（選んでいなければ null） */
export type EvmTarget = { nth: number; basis: Date | null };
