import type { Page } from "../../../shared/types";
import { MINUTES_FOLDER } from "../../note/workspace";
import { TEMPLATE_FOLDER, workspaces } from "../../store";
import { seriesFolder } from "./domain/recap";

/** 議事録の置き場所の初めの値。前回の会議（last）と同じ所、無ければ「議事録」 */
export const firstFolder = (last: Page | null) => (last ? (last.folder ?? "") : MINUTES_FOLDER);

/** 議事録の置き場所。今の値・前回と同じ所・会議の名前の所を先に、残りのワークスペースを後に並べる */
export function FolderSelect({ value, onValue, meeting, last, label, caption }: { value: string; onValue: (folder: string) => void; meeting: string; last: Page | null; label?: string; caption?: string }) {
  const own = meeting.trim() ? [seriesFolder(meeting)] : [];
  const folders = new Set([value, firstFolder(last), MINUTES_FOLDER, ...own, ...workspaces().filter((ws) => ws !== TEMPLATE_FOLDER)]);
  folders.delete("");
  return (
    <label class="copilot-field">
      {caption}
      <select aria-label={label} value={value} onChange={(e) => onValue(e.currentTarget.value)}>
        {[...folders].map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
        <option value="">未分類</option>
      </select>
    </label>
  );
}
