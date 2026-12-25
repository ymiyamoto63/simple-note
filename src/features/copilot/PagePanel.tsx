import { AnswerPanel } from "./AnswerPanel";
import type { PanelKind } from "./domain/panels";
import { DraftPanel } from "./DraftPanel";
import { JudgePanel } from "./JudgePanel";
import type { PanelProps } from "./panelProps";
import { PickPanel } from "./PickPanel";

/** ページの中で開く、Copilot との受け渡し。開いた時に読み込む */
export function PagePanel({ kind, ...props }: PanelProps & { kind: PanelKind }) {
  return kind === "answer" ? <AnswerPanel {...props} /> : kind === "judge" ? <JudgePanel {...props} /> : kind === "draft" ? <DraftPanel {...props} /> : <PickPanel {...props} review={kind === "review"} />;
}
