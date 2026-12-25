import { useMemo, useState } from "preact/hooks";
import { itemText, NONE } from "../decisions/domain/decisions";
import { plainText } from "../tasks/domain/tasks";
import { sourceOf } from "./domain/material";
import { applyEntries, type Entry, hasSection, MINUTES, minutesPrompt, planMinutes, REVIEW, REVIEW_POINTS, reviewPrompt } from "./domain/minutes";
import type { PanelProps } from "./panelProps";
import { Frame, Steps, useSource } from "./Steps";

const POINTS_KEY = "copilot-review-points";
const MAX_TERMS = 40;

/** 議事録の仕上げと、設計書のレビュー。答えから項目を取り出し、入れる物を選ぶ */
export function PickPanel({ page, part, people, glossary, onApply, onClose, review }: PanelProps & { review: boolean }) {
  const { source, what, swap } = useSource(part, sourceOf(page.body));
  const [answer, setAnswer] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [points, setPoints] = useState(() => localStorage.getItem(POINTS_KEY) || REVIEW_POINTS);
  const kinds = review ? REVIEW : MINUTES;
  const planOf = (body: string, text: string) => planMinutes(body, text, people, new Date(), kinds);
  const plan = useMemo(() => (answer === null ? null : planOf(page.body, answer)), [answer, page.body, people.join("\n")]);
  const chosen = plan?.entries.filter((e) => !off.has(e.id)) ?? [];

  const prompt = useMemo(() => {
    if (!source) return null;
    if (!review) return minutesPrompt(source, page.title, new Date(page.createdAt));
    const used = [...new Set(glossary.pattern ? source.match(glossary.pattern) : [])].slice(0, MAX_TERMS);
    const terms = used.flatMap((t) => glossary.terms.get(t) ?? []);
    return reviewPrompt(source, page.title, points, terms);
  }, [source, page.title, points, glossary, review]);

  /** 書式付きと文字だけのうち、項目を読み取れた方を使う */
  const read = (texts: string[]) => {
    const found = texts.find((t) => {
      const p = planOf(page.body, t);
      return p.entries.length + p.same > 0;
    });
    if (found === undefined) {
      const none = texts.some((t) => t.split("\n").some((l) => /なし|特にありません/.test(l) && NONE.test(plainText(itemText(l)))));
      if (none) return review ? "指摘は「なし」でした。" : "どの項目も「なし」でした。";
      return `${kinds.map((k) => k.name).join("・")}が見つかりませんでした。答えの全体をコピーしたか確かめてください。`;
    }
    setOff(new Set());
    setAnswer(found);
    return "";
  };

  const apply = () => {
    if (answer === null || !chosen.length) return;
    const ids = new Set(chosen.map((e) => e.id));
    // 選んでいる間に本文が変わっていても合うよう、今の本文でもう一度比べる
    onApply((body) => applyEntries(body, planOf(body, answer).entries.filter((e) => ids.has(e.id))), `${chosen.length}件を取り込みました`, chosen[0]?.lines[0] ?? "");
  };

  const toggle = (id: string) => {
    const next = new Set(off);
    if (!next.delete(id)) next.add(id);
    setOff(next);
  };

  return (
    <Frame title={review ? "Copilotで設計書をレビューする" : "Copilotで議事録を仕上げる"} onClose={onClose}>
      {!plan ? (
        <Steps prompt={prompt} what={what} onAnswer={read}>
          {swap}
          {review && (
            <details>
              <summary>確認の観点を変える</summary>
              <textarea
                class="copilot-points"
                aria-label="確認の観点（1行に1つ）"
                value={points}
                onInput={(e) => {
                  setPoints(e.currentTarget.value);
                  localStorage.setItem(POINTS_KEY, e.currentTarget.value);
                }}
              />
              <p class="muted">1行に1つ書きます。この端末に覚えます。すべて消して開き直すと、はじめの観点に戻ります。</p>
            </details>
          )}
        </Steps>
      ) : (
        <>
          <p>{plan.entries.length ? "このページに入れる物を選んでください。元の文章は消えません。" : "新しく入れる物はありませんでした。すべてこのページに書いてあります。"}</p>
          {kinds.map(({ kind, name }) => {
            const list = plan.entries.filter((e) => e.kind === kind);
            return (
              list.length > 0 && (
                <fieldset key={kind}>
                  <legend>
                    {name}
                    {!hasSection(page.body, kind) && list.some((e) => e.before === undefined) && <span class="muted">見出しを作って入れます</span>}
                  </legend>
                  {list.map((e) => (
                    <label key={e.id}>
                      <input type="checkbox" checked={!off.has(e.id)} onChange={() => toggle(e.id)} />
                      <EntryText entry={e} />
                    </label>
                  ))}
                </fieldset>
              )
            );
          })}
          {plan.same > 0 && plan.entries.length > 0 && <p class="muted">すでに書いてある{plan.same}件は入れません。</p>}
          <div class="copilot-row">
            {plan.entries.length > 0 && (
              <button class="primary" disabled={!chosen.length} onClick={apply}>
                {chosen.length}件を取り込む
              </button>
            )}
            <button onClick={() => setAnswer(null)}>答えを貼り直す</button>
          </div>
        </>
      )}
    </Frame>
  );
}

const bare = (line: string) => plainText(itemText(line));

function EntryText({ entry: { lines, before } }: { entry: Entry }) {
  const [first = "", ...subs] = lines;
  if (before === undefined) return <span>{[bare(first), ...subs.map((s) => `　${bare(s)}`)].join("\n")}</span>;
  return (
    <span>
      <span class="diff-del">{bare(before)}</span>
      <span class="diff-add">{bare(first)}</span>
    </span>
  );
}
