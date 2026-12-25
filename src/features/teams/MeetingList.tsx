import { useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { dayKey } from "../../note/calendar";
import { MINUTES_FOLDER, summaryPath } from "../../note/workspace";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";
import { createPage, deletePage, recordUndo, TEMPLATE_FOLDER, workspaces } from "../../store";
import { type Digest, looksPrivate } from "./domain/daily";
import { lastMeeting, recapBody, seriesFolder } from "./domain/recap";

/** 何件もの会議をまとめた答えから、選んだ会議だけを議事録ページにする */
export function MeetingList({ digest, pages }: { digest: Digest; pages: Page[] }) {
  /** 自分で変えた所だけを持つ */
  const [own, setOwn] = useState<Record<number, { on?: boolean; folder?: string }>>({});
  const places = workspaces().filter((ws) => ws !== TEMPLATE_FOLDER);
  const rows = digest.meetings.map((recap, i) => {
    const day = recap.day || dayKey(new Date());
    const title = `${recap.name || "Teams 会議"} ${day}`;
    const same = pages.find((p) => p.title.trim() === title);
    const hidden = looksPrivate(recap.name);
    const last = lastMeeting(pages, recap.name);
    const auto = last ? (last.folder ?? "") : MINUTES_FOLDER;
    const folder = own[i]?.folder ?? auto;
    return {
      recap,
      day,
      title,
      same,
      hidden,
      folder,
      folders: [...new Set([folder, auto, MINUTES_FOLDER, ...(recap.name ? [seriesFolder(recap.name)] : []), ...places])].filter(Boolean),
      on: own[i]?.on ?? (!same && !hidden),
      tasks: recap.tasks.filter((t) => t.startsWith("- ")).length,
    };
  });
  const chosen = rows.filter((r) => r.on);
  const set = (i: number, change: { on?: boolean; folder?: string }) => setOwn({ ...own, [i]: { ...own[i], ...change } });

  const create = () => {
    const make = () => chosen.map((r) => createPage({ title: r.title, folder: r.folder || null, body: recapBody(r.recap, r.day) }));
    let made = make();
    const undo = async () => {
      await Promise.all(made.map((p) => deletePage(p.id)));
      made = [];
    };
    recordUndo({ undo, redo: () => void (made = make()) });
    const [first] = made;
    // 1件ならそのページ、全部が同じ場所ならそのまとめ、ばらばらなら「最近」に並ぶホームへ
    if (made.length === 1 && first) navigate(`/p/${first.id}`);
    else navigate(first?.folder && made.every((p) => p.folder === first.folder) ? summaryPath(first.folder) : "/");
    toast(`議事録を${made.length}件作りました`, { label: "元に戻す", run: () => void undo() });
  };

  return (
    <section class="copilot-panel" aria-label="作るページ">
      <b>会議が{rows.length}件あります</b>
      {rows.map((r, i) => (
        <div class="copilot-row meeting-row" key={i}>
          <label>
            <input type="checkbox" checked={r.on} onChange={(e) => set(i, { on: e.currentTarget.checked })} />
            <span>
              {r.title}
              <small class="muted">
                {[r.recap.time, r.tasks ? `宿題 ${r.tasks}件` : "", r.recap.day ? "" : "日付が読み取れないので今日にします", r.hidden ? "内輪の会議かもしれないので外しています" : ""].filter(Boolean).join("・")}
              </small>
            </span>
          </label>
          {r.same && (
            <button class="ghost small" onClick={() => r.same && navigate(`/p/${r.same.id}`)}>
              もうあります（開く）
            </button>
          )}
          <span class="copilot-field">
            <select aria-label={`「${r.title}」の置き場所`} value={r.folder} onChange={(e) => set(i, { folder: e.currentTarget.value })}>
              {r.folders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
              <option value="">未分類</option>
            </select>
          </span>
        </div>
      ))}
      {digest.rest && (
        <details>
          <summary>どの会議にも入らなかった文（ページには入りません）</summary>
          <p class="meeting-rest">{digest.rest}</p>
        </details>
      )}
      <div class="copilot-row">
        <button class="primary" disabled={!chosen.length} onClick={create}>
          {chosen.length}件の議事録を作る
        </button>
        <span class="muted">このアプリを開ける全員が読めます。</span>
      </div>
    </section>
  );
}
