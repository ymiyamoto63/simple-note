import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "../../kit/icons";
import { copilotUrl } from "./promptPage";
import { handToCopilot } from "./window";

/** Copilot との受け渡しの枠。ページの中に開く */
export function Frame({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const box = useRef<HTMLElement>(null);
  // 本文の途中の右クリックから始めた時も見えるように
  useEffect(() => box.current?.scrollIntoView({ block: "nearest" }), []);
  return (
    <section class="copilot-panel" ref={box} aria-label={title}>
      <div class="copilot-head">
        <b>{title}</b>
        <button class="icon" title="閉じる" aria-label="閉じる" onClick={onClose}>
          <Icon name="close" size={15} />
        </button>
      </div>
      {children}
    </section>
  );
}

type StepsProps = {
  /** 渡す文。null なら、まだ渡せない */
  prompt: string | null;
  /** 何を渡すか（「選んだ部分（1,200字）」） */
  what: string;
  /** コピーのボタンの上に置く設定 */
  children?: ComponentChildren;
  /** 貼られた答え（書式付きを直した物と、文字だけの物）。使えなければ、その訳を返す */
  onAnswer: (texts: string[]) => string;
};

/** 1. コピーして渡す、2. 答えを貼る */
export function Steps({ prompt, what, children, onAnswer }: StepsProps) {
  const [sent, setSent] = useState<"ok" | "failed" | null>(null);
  const answer = useRef<HTMLTextAreaElement>(null);
  const send = async () => {
    if (!prompt) return;
    const ok = await handToCopilot(prompt, copilotUrl());
    setSent(ok ? "ok" : "failed");
    // 戻ってきたら、そのまま貼れるように
    answer.current?.focus({ preventScroll: true });
  };
  const own = prompt?.split("\n", 1)[0] ?? "";
  return (
    <ol>
      <li>
        コピーして、Copilot に貼って送ります。
        {children}
        <div class="copilot-row">
          <button class="primary" disabled={!prompt} onClick={() => void send()}>
            {sent === "ok" ? "もう一度コピーして Copilot を開く" : "コピーして Copilot を開く"}
          </button>
          <span class="muted">{what}</span>
        </div>
        {sent && <p role="status">{sent === "ok" ? "コピーしました。Copilot の入力欄に貼り付けて送信してください。" : "クリップボードに入れられませんでした。もう一度押してください。"}</p>}
      </li>
      <li>
        Copilot の答えをコピーして、ここに貼ります。
        <AnswerBox
          input={answer}
          onAnswer={(texts) => (own && texts.some((t) => t.includes(own)) ? "これは Copilot に渡す文です。Copilot の答えをコピーしてから貼ってください。" : onAnswer(texts))}
        />
      </li>
    </ol>
  );
}

/** 答えを貼る欄。書式付きの答えは Markdown に直して渡す */
export function AnswerBox({ input, onAnswer }: { input?: { current: HTMLTextAreaElement | null }; onAnswer: StepsProps["onAnswer"] }) {
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState("");
  const read = (texts: string[]) => {
    const some = texts.filter((t) => t.trim());
    setDraft(some[0] ?? "");
    setProblem(some.length ? onAnswer(some) : "");
  };
  const paste = async (html: string, text: string) => {
    const { htmlToMarkdown, looksLikeRichHtml } = await import("../../editor/htmlToMarkdown");
    read([looksLikeRichHtml(html) ? htmlToMarkdown(html) : "", text]);
  };
  return (
    <>
      <textarea
        ref={input}
        value={draft}
        aria-label="Copilot の答え"
        placeholder="ここに貼り付け"
        onInput={(e) => setDraft(e.currentTarget.value)}
        onPaste={(e) => {
          const html = e.clipboardData?.getData("text/html") ?? "";
          const text = e.clipboardData?.getData("text/plain") ?? "";
          if (!html && !text) return;
          e.preventDefault();
          void paste(html, text);
        }}
      />
      {problem && <p role="alert">{problem}</p>}
      {draft.trim() && (
        <div class="copilot-row">
          <button onClick={() => read([draft])}>この内容を読み取る</button>
        </div>
      )}
    </>
  );
}

/** 選んだ部分だけを渡すか、ページ全体を渡すか */
export function useSource(part: string, whole: string) {
  const [all, setAll] = useState(!part);
  const source = all ? whole : part;
  const what = `${all ? "ページ全体" : "選んだ部分"}（${source.length.toLocaleString()}字）`;
  const swap = part ? (
    <div class="copilot-row">
      <button onClick={() => setAll(!all)}>{all ? "選んだ部分だけにする" : "ページ全体にする"}</button>
    </div>
  ) : null;
  return { source, what, swap, part: all ? "" : part };
}
