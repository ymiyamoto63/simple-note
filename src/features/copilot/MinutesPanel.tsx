import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { Icon } from "../../kit/icons";
import { itemText } from "../decisions/domain/decisions";
import { plainText } from "../tasks/domain/tasks";
import { applyEntries, type Entry, hasSection, isOwnPrompt, KINDS, minutesPrompt, minutesSource, planMinutes } from "./domain/minutes";
import { handToCopilot } from "./window";

type Props = {
  page: Page;
  /** 選んでいた部分。空ならページ全体を渡す */
  part: string;
  people: string[];
  url: string;
  /** 貼り付けた HTML を Markdown にする。書式の無い HTML なら空 */
  toMarkdown: (html: string) => string;
  /** rewrite は今の本文から新しい本文を作る。line は最初に見せる行 */
  onApply: (rewrite: (body: string) => string, count: number, line: string) => void;
  onClose: () => void;
};

/** 議事録の仕上げ。指示文とメモを Copilot へ渡し、返ってきた答えから入れる物を選ぶ */
export function MinutesPanel({ page, part, people, url, toMarkdown, onApply, onClose }: Props) {
  const box = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [whole, setWhole] = useState(!part);
  const [sent, setSent] = useState<"ok" | "failed" | null>(null);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const source = whole ? minutesSource(page.body) : part;
  const plan = useMemo(() => (answer === null ? null : planMinutes(page.body, answer, people)), [answer, page.body, people.join("\n")]);
  const chosen = plan?.entries.filter((e) => !off.has(e.id)) ?? [];

  // 本文の途中の右クリックから始めた時も見えるように
  useEffect(() => box.current?.scrollIntoView({ block: "nearest" }), [part]);

  const send = async () => {
    const ok = await handToCopilot(minutesPrompt(source, page.title, new Date(page.createdAt)), url);
    setSent(ok ? "ok" : "failed");
    // 戻ってきたら、そのまま貼れるように
    input.current?.focus({ preventScroll: true });
  };

  /** 書式付きと文字だけのうち、項目を読み取れた方を使う */
  const read = (texts: string[]) => {
    const found = texts.find((t) => {
      const p = planMinutes(page.body, t, people);
      return !isOwnPrompt(t) && p.entries.length + p.same > 0;
    });
    setDraft(found ?? texts.find((t) => t.trim()) ?? "");
    setProblem(
      found !== undefined
        ? ""
        : texts.some(isOwnPrompt)
          ? "これは Copilot に渡す文です。Copilot の答えをコピーしてから貼ってください。"
          : "決定事項・未決事項・やることが見つかりませんでした。答えの全体をコピーしたか確かめてください。",
    );
    setOff(new Set());
    setAnswer(found ?? null);
  };

  const apply = () => {
    if (answer === null || !chosen.length) return;
    const ids = new Set(chosen.map((e) => e.id));
    const line = chosen[0]?.lines[0] ?? "";
    // 選んでいる間に本文が変わっていても合うよう、今の本文でもう一度比べる
    onApply((body) => applyEntries(body, planMinutes(body, answer, people).entries.filter((e) => ids.has(e.id))), chosen.length, line);
  };

  const toggle = (id: string) => {
    const next = new Set(off);
    if (!next.delete(id)) next.add(id);
    setOff(next);
  };

  return (
    <section class="minutes" ref={box} aria-label="Copilotで議事録を仕上げる">
      <div class="minutes-head">
        <b>Copilotで議事録を仕上げる</b>
        <button class="icon" title="閉じる" aria-label="閉じる" onClick={onClose}>
          <Icon name="close" size={15} />
        </button>
      </div>
      {!plan ? (
        <ol>
          <li>
            指示文とメモをコピーして、Copilot に貼って送ります。
            <div class="minutes-row">
              <button class="primary" disabled={!source} onClick={() => void send()}>
                {sent === "ok" ? "もう一度コピーして Copilot を開く" : "コピーして Copilot を開く"}
              </button>
              <span class="muted">
                {whole ? "ページ全体" : "選んだ部分"}（{source.length.toLocaleString()}字）
              </span>
              {part && <button onClick={() => setWhole(!whole)}>{whole ? "選んだ部分だけにする" : "ページ全体にする"}</button>}
            </div>
            {sent && <p role="status">{sent === "ok" ? "コピーしました。Copilot の入力欄に貼り付けて送信してください。" : "クリップボードに入れられませんでした。もう一度押してください。"}</p>}
          </li>
          <li>
            Copilot の答えをコピーして、ここに貼ります。
            <textarea
              ref={input}
              value={draft}
              aria-label="Copilot の答え"
              placeholder="ここに貼り付け"
              onInput={(e) => setDraft(e.currentTarget.value)}
              onPaste={(e) => {
                const text = e.clipboardData?.getData("text/plain") ?? "";
                const md = toMarkdown(e.clipboardData?.getData("text/html") ?? "");
                if (!text && !md) return;
                e.preventDefault();
                read([md, text]);
              }}
            />
            {problem && <p role="alert">{problem}</p>}
            {draft.trim() && (
              <div class="minutes-row">
                <button onClick={() => read([draft])}>この内容を読み取る</button>
              </div>
            )}
          </li>
        </ol>
      ) : (
        <>
          <p>{plan.entries.length ? "このページに入れる物を選んでください。元の文章は消えません。" : "新しく入れる物はありませんでした。すべてこのページに書いてあります。"}</p>
          {KINDS.map(({ kind, name }) => {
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
          <div class="minutes-row">
            {plan.entries.length > 0 && (
              <button class="primary" disabled={!chosen.length} onClick={apply}>
                {chosen.length}件を取り込む
              </button>
            )}
            <button onClick={() => (setAnswer(null), setDraft(""))}>答えを貼り直す</button>
          </div>
        </>
      )}
    </section>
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
