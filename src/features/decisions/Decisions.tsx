import { useMemo, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { type Decision, decisionsOf } from "./domain/decisions";
import { openAt } from "../../store/jump";
import { searchFold } from "../../note/normalize";
import { getReferenceTick, state, TEMPLATE_FOLDER } from "../../store";
import { timeAgo } from "../../kit/util";

const SHOW = 200;

/** 各ページの「決定事項」「未決事項」の見出しの下を集めた一覧。本文を読むだけで、別のデータは持たない */
export function Decisions() {
  const tick = getReferenceTick("");
  const [kind, setKind] = useState<Decision["kind"]>("decided");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(SHOW);
  const all = useMemo(() => {
    const out: { page: Page; items: Decision[] }[] = [];
    for (const page of state.pages.values()) {
      const items = page.folder === TEMPLATE_FOLDER ? [] : decisionsOf(page);
      if (items.length) out.push({ page, items });
    }
    // 会議の順に見返せるよう、後から直しても動かない作成日で並べる
    return out.sort((a, b) => b.page.createdAt - a.page.createdAt);
  }, [tick]);
  const count = (k: Decision["kind"]) => all.reduce((n, g) => n + g.items.filter((d) => d.kind === k).length, 0);
  const groups = useMemo(() => {
    const words = searchFold(q).split(/\s+/).filter(Boolean);
    return all
      .map(({ page, items }) => {
        const where = searchFold(`${page.title} ${page.folder ?? ""}`);
        return { page, items: items.filter((d) => d.kind === kind && words.every((w) => where.includes(w) || searchFold(d.text).includes(w))) };
      })
      .filter((g) => g.items.length);
  }, [all, kind, q]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  let left = limit;
  const tab = (k: Decision["kind"], label: string) => (
    <button class={kind === k ? "is-on" : ""} aria-pressed={kind === k} onClick={() => setKind(k)}>
      {label}
      <span class="count">{count(k)}</span>
    </button>
  );
  return (
    <div class="home tasks decisions">
      <div class="tasks-head">
        <h1>決定事項</h1>
        <div class="tasks-filter">
          <div class="seg" role="group" aria-label="表示する種類">
            {tab("decided", "決定")}
            {tab("open", "未決")}
          </div>
          <input class="list-filter" type="search" value={q} placeholder="言葉・ページ・場所で絞る" aria-label="絞り込み" onInput={(e) => setQ(e.currentTarget.value)} />
        </div>
      </div>
      {groups.map(({ page, items }) => {
        const shown = items.slice(0, Math.max(0, left));
        left -= shown.length;
        if (!shown.length) return null;
        return (
          <section key={page.id}>
            <h2>
              <a
                href={`/p/${page.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  openAt(page.id, {});
                }}
              >
                {page.title || "無題"}
              </a>
              {page.folder && <span class="row-folder">{page.folder}</span>}
              <span class="row-meta">{timeAgo(page.createdAt)}</span>
            </h2>
            {shown.map((d, i) => (
              <div key={i} class={"task" + (d.sub ? " is-sub" : "")}>
                <button class="task-text" title="書いてある場所を開く" onClick={() => openAt(page.id, { line: d.raw })}>
                  {d.text}
                </button>
              </div>
            ))}
          </section>
        );
      })}
      {total > limit && (
        <button class="ghost small" onClick={() => setLimit(limit + SHOW)}>
          続きを表示（あと {total - limit} 件）
        </button>
      )}
      {!total && (
        <p class="muted tasks-empty">{q.trim() ? "合うものはありません。" : `本文に「${kind === "decided" ? "決定事項" : "未決事項"}」という見出しを作ると、その下に書いたことがここに集まります。`}</p>
      )}
    </div>
  );
}
