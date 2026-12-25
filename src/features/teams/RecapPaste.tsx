import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { dayKey } from "../../note/calendar";
import { MINUTES_FOLDER } from "../../note/workspace";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";
import { createPage, people, state, TEMPLATE_FOLDER, workspaces } from "../../store";
import { DailySetup } from "./DailySetup";
import { isDailyPrompt, isNoMeeting, splitMeetings } from "./domain/daily";
import { lastMeeting, readRecap, recapBody, seriesFolder } from "./domain/recap";
import { MeetingList } from "./MeetingList";

/** Teams の会議の要約を貼って、議事録ページを作る。Microsoft には問い合わせない */
export function RecapPaste() {
  const [text, setText] = useState("");
  // autoFocus は、画面を読み込んで最初の1回しか効かない
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);
  /** 自分で直した値。直していなければ、貼った文から読み取った値を使う */
  const [own, setOwn] = useState<{ name?: string; day?: string; folder?: string }>({});
  const recap = useMemo(() => readRecap(text, people()), [text]);
  const daily = useMemo(() => splitMeetings(text, people()), [text]);
  const nothing = isDailyPrompt(text) ? "これは Copilot に渡す文です。Copilot の答えをコピーしてから貼ってください。" : isNoMeeting(text) ? "議事録にする会議はありません。" : "";
  const pages = [...state.pages.values()].filter((p) => p.folder !== TEMPLATE_FOLDER);

  const name = own.name ?? recap.name;
  const day = own.day || recap.day || dayKey(new Date());
  const last = lastMeeting(pages, name);
  const folder = own.folder ?? (last ? (last.folder ?? "") : MINUTES_FOLDER);
  const title = `${name.trim() || "Teams 会議"} ${day}`;
  const same = pages.find((p) => p.title.trim() === title);
  const folders = [...new Set([folder, last?.folder ?? MINUTES_FOLDER, MINUTES_FOLDER, ...(name.trim() ? [seriesFolder(name)] : []), ...workspaces().filter((ws) => ws !== TEMPLATE_FOLDER)])].filter(Boolean);

  const paste = async (html: string, plain: string) => {
    const { htmlToMarkdown, looksLikeRichHtml } = await import("../../editor/htmlToMarkdown");
    setText((looksLikeRichHtml(html) && htmlToMarkdown(html)) || plain);
  };
  const create = () => {
    const page = createPage({ title, folder: folder || null, body: recapBody(recap, day) });
    navigate(`/p/${page.id}`);
    toast("議事録を作りました。決定事項は、右上の … の「議事録を仕上げる」で足せます");
  };

  return (
    <div class="home ask">
      <h1>Teamsの要約から議事録を作る</h1>
      <p class="muted">Teams の会議の要約で「共有」→「メールで共有」を選び、できた下書きの本文をコピーして貼ります。何件もの会議を Copilot にまとめてもらった答えも、ここに貼ると会議ごとのページに分かれます。</p>
      <DailySetup />
      <textarea
        class="ask-input recap-input"
        value={text}
        ref={input}
        rows={6}
        aria-label="Teams の要約"
        placeholder="ここに貼り付け"
        onInput={(e) => setText(e.currentTarget.value)}
        onPaste={(e) => {
          const html = e.clipboardData?.getData("text/html") ?? "";
          const box = e.currentTarget;
          // 書き足している途中の貼り付けは、いつもどおりその場所に入れる
          if (!html || (text.trim() && box.selectionEnd - box.selectionStart < text.length)) return;
          e.preventDefault();
          void paste(html, e.clipboardData?.getData("text/plain") ?? "");
        }}
      />
      {nothing && <p role="alert">{nothing}</p>}
      {!nothing && daily.meetings.length > 0 && <MeetingList key={text} digest={daily} pages={pages} />}
      {text.trim() && !nothing && !daily.meetings.length && (
        <section class="copilot-panel" aria-label="作るページ">
          <div class="copilot-row">
            <label class="copilot-field">
              会議名
              <input class="copilot-note" value={name} placeholder="Teams 会議" onInput={(e) => setOwn({ ...own, name: e.currentTarget.value })} />
            </label>
            <label class="copilot-field">
              日付
              <input class="copilot-note" type="date" value={day} onChange={(e) => setOwn({ ...own, day: e.currentTarget.value })} />
            </label>
            <label class="copilot-field">
              置き場所
              <select value={folder} onChange={(e) => setOwn({ ...own, folder: e.currentTarget.value })}>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
                <option value="">未分類</option>
              </select>
            </label>
          </div>
          <p role="status">
            {recap.tasks.length ? `宿題 ${recap.tasks.filter((t) => t.startsWith("- ")).length}件を「やること」に載せます。` : "宿題の見出しは見つかりませんでした。貼った文は「要約」に入ります。"}
            {last && last.folder === folder && `前回の「${last.title}」と同じ場所です。`}
          </p>
          {same && (
            <p role="alert">
              「{title}」はもうあります。
              <button class="ghost small" onClick={() => navigate(`/p/${same.id}`)}>
                開く
              </button>
            </p>
          )}
          <div class="copilot-row">
            <button class="primary" onClick={create}>
              議事録を作る
            </button>
            <span class="muted">このアプリを開ける全員が読めます。</span>
          </div>
        </section>
      )}
    </div>
  );
}
