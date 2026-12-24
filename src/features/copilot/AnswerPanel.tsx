import { useMemo, useState } from "preact/hooks";
import { minutesSource } from "./domain/minutes";
import { cleanAnswer, insertBelow, localLinks, losesLines, mergeParts, partsOf, replaceText } from "./domain/answer";
import { state } from "../../store";
import type { PanelProps } from "./panelProps";
import { AnswerBox, Frame, useSource } from "./Steps";

/** 変わらない所は、前後のこの行数だけ見せる */
const AROUND = 2;

/** Copilot が直した文章を、元の文章と比べて、入れる所だけ選ぶ */
export function AnswerPanel({ page, part, from, onApply, onClose }: PanelProps) {
  const { source, what, swap } = useSource(part, minutesSource(page.body));
  const [answer, setAnswer] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<number>>(new Set());
  const parts = useMemo(() => (answer === null ? [] : partsOf(source, answer)), [source, answer]);
  const changes = parts.flatMap((p) => ("same" in p ? [] : [p]));
  const count = changes.filter((p) => !off.has(p.id)).length;

  const read = (texts: string[]) => {
    const text = localLinks(cleanAnswer(texts[0] ?? ""), (id) => state.pages.get(id)?.title);
    if (!text) return "答えが空でした。もう一度コピーしてください。";
    setOff(new Set(partsOf(source, text).flatMap((p) => (!("same" in p) && losesLines(p) ? [p.id] : []))));
    setAnswer(text);
    return "";
  };
  const toggle = (id: number) => {
    const next = new Set(off);
    if (!next.delete(id)) next.add(id);
    setOff(next);
  };
  const firstLine = (lines: string[]) => lines.find((l) => l.trim()) ?? "";
  const replace = () => {
    const next = mergeParts(parts, (id) => !off.has(id));
    const first = changes.find((p) => !off.has(p.id));
    onApply((body) => replaceText(body, source, from, next), `${count}か所を直しました`, firstLine(first?.add ?? []));
  };
  const below = () => answer !== null && onApply((body) => insertBelow(body, part && source === part ? source : "", from, answer), "元の文章の下に足しました", firstLine(answer.split("\n")));

  return (
    <Frame title="Copilotの答えを取り込む" onClose={onClose}>
      {answer === null ? (
        <>
          <p>
            Copilot の答えをコピーして貼ると、元の文章との違いが出ます。<span class="muted">比べる相手：{what}</span>
          </p>
          {swap}
          <AnswerBox onAnswer={read} />
        </>
      ) : (
        <>
          <p>{changes.length ? "入れる所を選んでください。選ばない所は、元の文章のままです。" : "元の文章との違いはありませんでした。"}</p>
          {changes.some(losesLines) && <p class="muted">行が大きく減る所は、消してよいか確かめられるよう、はじめは外してあります。</p>}
          {changes.length > 0 && (
            <div class="diff copilot-diff">
              {parts.map((p, i) =>
                "same" in p ? (
                  <Same key={`s${i}`} lines={p.same} first={i === 0} last={i === parts.length - 1} />
                ) : (
                  <label key={p.id}>
                    <input type="checkbox" checked={!off.has(p.id)} aria-label={`${p.id + 1}か所目を入れる`} onChange={() => toggle(p.id)} />
                    <span>
                      {p.del.filter((l) => l.trim()).map((l, n) => <span key={`d${n}`} class="diff-del">{l}</span>)}
                      {p.add.filter((l) => l.trim()).map((l, n) => <span key={`a${n}`} class="diff-add">{l}</span>)}
                    </span>
                  </label>
                ),
              )}
            </div>
          )}
          <div class="copilot-row">
            {changes.length > 0 && (
              <>
                <button class="primary" disabled={!count} onClick={replace}>
                  {count}か所を直す
                </button>
                <button title="要約や翻訳のように、元の文章も残したい時に" onClick={below}>
                  元の文章を残して、下に足す
                </button>
              </>
            )}
            <button onClick={() => setAnswer(null)}>答えを貼り直す</button>
          </div>
        </>
      )}
    </Frame>
  );
}

function Same({ lines, first, last }: { lines: string[]; first: boolean; last: boolean }) {
  const text = lines.filter((l) => l.trim());
  const head = first ? 0 : AROUND;
  const tail = last ? 0 : AROUND;
  const cut = text.length > head + tail + 1;
  const show = cut ? [...text.slice(0, head), "…", ...text.slice(text.length - tail)] : text;
  return (
    <>
      {show.map((l, i) => (
        <div key={i} class="diff-same">
          {l}
        </div>
      ))}
    </>
  );
}
