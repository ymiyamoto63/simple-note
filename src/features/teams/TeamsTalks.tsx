import "./teamsTalks.css";
import { useMemo, useState } from "preact/hooks";
import { navigate } from "../../kit/router";
import { getTick, state } from "../../store";
import { dateTime, talksIn } from "./domain/teamsLink";
import { ancestors } from "../../../shared/frontmatter";

/** 【実験】話した場所。同じワークスペースのページに貼られた Teams の会話を、新しい順に1か所で見せる */
export function TeamsTalks({ folder }: { folder: string | null }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const tick = getTick();
  // 入れ子なら上の段も選べる。会話が1つも無い段は出さない
  const scopes = useMemo(
    () =>
      ancestors(folder)
        .reverse()
        .map((path) => ({ path, talks: talksIn(state.pages.values(), path) }))
        .filter((s) => s.talks.length > 0),
    [folder, tick],
  );
  const scope = scopes.find((s) => s.path === picked) ?? scopes[0];
  if (!scope) return null;
  return (
    <details class="talks" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        話した場所：「{scope.path}」の Teams の会話（{scope.talks.length}）
      </summary>
      {open && (
        <>
          {scopes.length > 1 && (
            <div class="talk-scopes">
              {scopes.map((s) => (
                <button key={s.path} aria-pressed={s === scope} onClick={() => setPicked(s.path)}>
                  {s.path}（{s.talks.length}）
                </button>
              ))}
            </div>
          )}
          <ul>
            {scope.talks.map((t) => (
              <li key={t.key}>
                <a class="talk-open" href={t.url} target="_blank" rel="noreferrer" title="Teams で開く">
                  <span class="talk-where">{t.where}</span>
                  <span class="talk-at">{t.at === null ? "日時なし" : dateTime(t.at)}</span>
                  {t.text && <span class="talk-text">{t.text}</span>}
                </a>
                <a class="talk-page" href={`/p/${t.page.id}`} title="控えたページを開く" onClick={(e) => (e.preventDefault(), navigate(`/p/${t.page.id}`))}>
                  {t.page.title || "無題"}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
