import { useMemo } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { daysLeft, dueLabel } from "../../../shared/due";
import { navigate } from "../../kit/router";
import { monthsLater, pageStale, withStale } from "./domain/stale";
import { editPage, getReferenceTick, state, TEMPLATE_FOLDER } from "../../store";
import { toast } from "../../kit/toast";
import { nameOf, timeAgo } from "../../kit/util";

type Item = { page: Page; at: Date | null; raw: string };
function stalePages(): Item[] {
  const out: Item[] = [];
  for (const page of state.pages.values()) {
    const s = page.folder === TEMPLATE_FOLDER ? null : pageStale(page.body);
    if (s) out.push({ page, ...s });
  }
  return out.sort((a, b) => (a.at ? +a.at : 0) - (b.at ? +b.at : 0));
}
const isDue = (x: Item) => !x.at || daysLeft(x.at) <= 0;
export function staleCounts() {
  const all = stalePages();
  return { all: all.length, due: all.filter(isDue).length };
}

/** 見直す日（ページ情報の stale_after）を決めたページの一覧 */
export function Review() {
  const all = useMemo(stalePages, [getReferenceTick("")]);
  const again = ({ page, at }: Item, months: number) => {
    const before = page.body;
    const next = monthsLater(months);
    const body = withStale(before, next);
    editPage(page.id, { body });
    toast(`次に見直す日を ${next.getFullYear()}/${next.getMonth() + 1}/${next.getDate()} にしました`, {
      label: "元に戻す",
      run: () => {
        // その間にほかの人が書き換えていたら、消さないよう日付だけを戻す
        const now = state.pages.get(page.id)?.body;
        if (now !== undefined) editPage(page.id, { body: now === body ? before : at ? withStale(now, at) : now });
      },
    });
  };
  const section = (title: string, items: Item[], due: boolean) =>
    items.length > 0 && (
      <section class={due ? "is-over" : ""}>
        <h2>{title}</h2>
        {items.map((x) => (
          <div key={x.page.id} class="review-row">
            <a
              href={`/p/${x.page.id}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(`/p/${x.page.id}`);
              }}
            >
              {x.page.title || "無題"}
              <small>
                {[x.page.folder, `最後の更新 ${nameOf(x.page.updatedBy)}・${timeAgo(x.page.updatedAt)}`].filter(Boolean).join("・")}
              </small>
            </a>
            <span class={"task-due" + (due ? " is-over" : "")}>{x.at ? dueLabel(x.at) : `読めない日付: ${x.raw}`}</span>
            {due && (
              <select
                class="who"
                aria-label={`「${x.page.title || "無題"}」を見直した`}
                value=""
                onChange={(e) => {
                  const n = Number(e.currentTarget.value);
                  e.currentTarget.value = "";
                  if (n) again(x, n);
                }}
              >
                <option value="">見直した</option>
                <option value="3">次は3か月後</option>
                <option value="6">次は6か月後</option>
                <option value="12">次は1年後</option>
              </select>
            )}
          </div>
        ))}
      </section>
    );
  return (
    <div class="home tasks">
      <div class="tasks-head">
        <h1>見直し</h1>
      </div>
      {section("見直しの時期です", all.filter(isDue), true)}
      {section("これから", all.filter((x) => !isDue(x)), false)}
      {!all.length && <p class="muted tasks-empty">見直す日を決めたページはありません。ページ右上の … の「ページ情報（OKF）」で stale_after に日付を書くと、ここに集まります。</p>}
    </div>
  );
}
