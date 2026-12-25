import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { canDecide, decide, type Decision, decisionsOf } from "./domain/decisions";
import { isUnder } from "../../note/workspace";
import { openAt } from "../../store/jump";
import { searchFold } from "../../../shared/normalize";
import { currentNotebook, getReferenceTick, reviseBody, state, TEMPLATE_FOLDER } from "../../store";
import { toast } from "../../kit/toast";
import { isImeKey } from "../../kit/ime";
import { timeAgo } from "../../kit/util";

const SHOW = 200;

/** 各ページの「決定事項」「未決事項」の見出しの下を集めた一覧。本文を読むだけで、別のデータは持たない */
export function Decisions() {
  const tick = getReferenceTick("");
  const [kind, setKind] = useState<Decision["kind"]>("decided");
  const [q, setQ] = useState("");
  /** 結論を書いている未決。ページと行で覚える */
  const [deciding, setDeciding] = useState<string | null>(null);
  const [limit, setLimit] = useState(SHOW);
  // ノートブックを見ている間は、その中の分だけから始める
  const book = currentNotebook();
  /** ノートブックの外も出すと選んだノートブック。切り替えると、また中だけに戻る */
  const [wideIn, setWideIn] = useState<string | null>(null);
  const only = book !== null && wideIn !== book ? book : null;
  const all = useMemo(() => {
    const out: { page: Page; items: Decision[] }[] = [];
    for (const page of state.pages.values()) {
      const items = page.folder === TEMPLATE_FOLDER || (only && !isUnder(page.folder, only)) ? [] : decisionsOf(page);
      if (items.length) out.push({ page, items });
    }
    // 会議の順に見返せるよう、後から直しても動かない作成日で並べる
    return out.sort((a, b) => b.page.createdAt - a.page.createdAt);
  }, [tick, only]);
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
          {book && (
            <div class="seg seg-book" role="group" aria-label="ノートブックで絞る">
              <button class={only ? "is-on" : ""} aria-pressed={!!only} title={`ノートブック「${book}」の中だけ`} onClick={() => setWideIn(null)}>
                {book}
              </button>
              <button class={only ? "" : "is-on"} aria-pressed={!only} onClick={() => setWideIn(book)}>
                全部の場所
              </button>
            </div>
          )}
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
            {shown.map((d, i) => {
              const key = `${page.id}:${d.raw}`;
              return (
                <div key={i} class={"task" + (d.sub ? " is-sub" : "")}>
                  <button class="task-text" title="書いてある場所を開く" onClick={() => openAt(page.id, { line: d.raw })}>
                    {d.text}
                  </button>
                  {/* 字下げした補足は、上の項目と一緒に移る */}
                  {canDecide(d) && !d.sub && deciding !== key && (
                    <button class="ghost small decide" aria-label={`「${d.text}」を決定にする`} onClick={() => setDeciding(key)}>
                      決まった
                    </button>
                  )}
                  {deciding === key && <Conclusion what={d.text} onCancel={() => setDeciding(null)} onDone={(answer) => (setDeciding(null), settle(page, d, answer))} />}
                </div>
              );
            })}
          </section>
        );
      })}
      {total > limit && (
        <button class="ghost small" onClick={() => setLimit(limit + SHOW)}>
          続きを表示（あと {total - limit} 件）
        </button>
      )}
      {!total && (
        <p class="muted tasks-empty">{q.trim() ? "合うものはありません。" : only ? `ノートブック「${only}」の中にはありません。「全部の場所」で、ほかの分も見られます。` : `本文に「${kind === "decided" ? "決定事項" : "未決事項"}」という見出しを作ると、その下に書いたことがここに集まります。`}</p>
      )}
    </div>
  );
}

/** 未決を、結論を付けて同じページの「決定事項」へ移す */
function settle(page: Page, d: Decision, answer: string) {
  const body = decide(state.pages.get(page.id)?.body ?? "", d.raw, answer);
  if (body === null) return toast("この行はほかの人が書き換えました。ページを開いて確かめてください", { label: "開く", run: () => openAt(page.id, {}) });
  const undo = reviseBody(page.id, body);
  toast(`「${page.title || "無題"}」の決定事項に移しました`, { label: "元に戻す", run: () => undo() || toast("その後に書き換わっているので、戻せませんでした") });
}

function Conclusion({ what, onDone, onCancel }: { what: string; onDone: (answer: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // 押してすぐ打った文字を落とさないよう、表示と同時に
  useLayoutEffect(() => input.current?.focus(), []);
  return (
    <form
      class="conclusion"
      onSubmit={(e) => {
        e.preventDefault();
        onDone(text);
      }}
    >
      <input
        value={text}
        ref={input}
        placeholder="結論（書かなくても移せます）"
        aria-label={`「${what}」の結論`}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (isImeKey(e)) return void (e.key === "Enter" && e.preventDefault());
          if (e.key === "Escape") onCancel();
        }}
      />
      <button class="primary small">決定にする</button>
      <button type="button" class="ghost small" onClick={onCancel}>
        やめる
      </button>
    </form>
  );
}
