import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { insertBelow } from "./domain/answer";
import { type Draft, DRAFT_KINDS, draftPrompt, readDraft, WBS } from "./domain/draft";
import { minutesSource } from "./domain/minutes";
import type { PanelProps } from "./panelProps";
import { Frame, Steps, useSource } from "./Steps";

/** 図と予定表の下書き。答えを描いて確かめてから、ページに足す */
export function DraftPanel({ page, part, from, render, canDraw, onApply, onClose }: PanelProps) {
  const src = useSource(part, minutesSource(page.body));
  const [kind, setKind] = useState(DRAFT_KINDS[0] ?? WBS);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [broken, setBroken] = useState(false);
  const prompt = useMemo(() => (src.source || note.trim() ? draftPrompt(kind, src.source, page.title, note) : null), [kind, src.source, page.title, note]);

  useEffect(() => {
    setBroken(false);
    if (!draft?.code) return;
    let live = true;
    void canDraw(draft.code).then((ok) => live && setBroken(!ok));
    return () => void (live = false);
  }, [draft]);

  const read = (texts: string[]) => {
    const found = texts.map((t) => readDraft(kind, t)).find((d) => d !== null);
    if (!found) return kind === WBS ? "予定表として読める表が見つかりませんでした。「開始」と「終了」の列に日付のある表か確かめてください。" : "図（Mermaid）が見つかりませんでした。答えの全体をコピーしたか確かめてください。";
    setDraft(found);
    return "";
  };
  const apply = () => {
    if (!draft) return;
    const { text } = draft;
    const line = (draft.code ?? text).split("\n").find((l) => l.trim()) ?? "";
    onApply((body) => insertBelow(body, src.part, from, text), draft.code ? "図を足しました" : "予定表を足しました", line);
  };

  return (
    <Frame title="Copilotで図・WBSを下書きする" onClose={onClose}>
      {!draft ? (
        <Steps prompt={prompt} what={src.what} onAnswer={read}>
          {src.swap}
          <div class="copilot-row">
            <label class="copilot-field">
              作る物
              <select value={kind} onChange={(e) => setKind(e.currentTarget.value)}>
                {DRAFT_KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <input class="copilot-note" value={note} placeholder="補足（例：ログインから注文まで）" aria-label="作りたい物の補足" onInput={(e) => setNote(e.currentTarget.value)} />
          </div>
        </Steps>
      ) : (
        <>
          <p>{src.part ? "選んだ部分の下に足します。" : "ページの最後に足します。"}足した後も、そのまま直せます。</p>
          {broken && <p role="alert">書き方に誤りがあり、図として描けません。Copilot に「Mermaid の文法の誤りを直して」と頼み、答えを貼り直してください。</p>}
          {draft.bad > 0 && <p role="alert">日付を読めない行が{draft.bad}行あります。足した後に直してください。</p>}
          <Preview text={draft.text} render={render} />
          <div class="copilot-row">
            <button class={broken ? "" : "primary"} onClick={apply}>
              {broken ? "このまま足す" : "ページに足す"}
            </button>
            <button onClick={() => setDraft(null)}>答えを貼り直す</button>
          </div>
        </>
      )}
    </Frame>
  );
}

function Preview({ text, render }: { text: string; render: PanelProps["render"] }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => box.current?.replaceChildren(render(text, () => {})), [text]);
  return <div class="copilot-preview" ref={box} />;
}
