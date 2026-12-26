import { useEffect, useMemo, useState } from "preact/hooks";
import { pastBody, state, TEMPLATE_FOLDER } from "../../store";
import { dayKey } from "../../note/calendar";
import { type JudgeKey, JUDGE_KEYS, judgedAt, judgeName, judgePrompt, putJudge, readAnswer, readBook, type Verdict } from "../evm/domain/judge";
import { basisOf } from "../evm/domain/evm";
import type { Past } from "../evm/domain/past";
import { ratesOf } from "../evm/domain/rates";
import { termName } from "../evm/domain/terms";
import { timesheetsOf } from "../evm/domain/timesheet";
import type { PanelProps } from "./panelProps";
import { Frame, Steps } from "./Steps";

const KEYS: JudgeKey[] = ["all", ...JUDGE_KEYS];
const COLOR = { 青: "is-blue", 黄: "is-yellow", 赤: "is-red" } as const;

/** 工数管理表の指標を、青・黄・赤で評価してもらう。答えは表の下に残し、表の上の指標にも色を出す */
export function JudgePanel({ page, evm, onApply, onClose }: PanelProps) {
  const [note, setNote] = useState("");
  const [found, setFound] = useState<Map<JudgeKey, Verdict> | null>(null);
  const [replace, setReplace] = useState(true);
  const { nth, basis } = evm ?? { nth: 0, basis: null };
  // 渡してから答えを貼るまでに数字が変わっても、渡した時の値で残す
  const [readAt] = useState(() => (past: string | null) => readBook(page.body, nth, basis, page, ratesOf(state.pages.values(), TEMPLATE_FOLDER), timesheetsOf(state.pages.values(), TEMPLATE_FOLDER), undefined, past));
  const [now] = useState(() => readAt(null));
  // 過ぎた基準日なら、その日の進捗が届いてから渡す
  const [past, setPast] = useState<Past | null>(null);
  useEffect(() => {
    if (!now || now.basis >= basisOf(null).day) return;
    const look = () => setPast(pastBody(page.id, now.basis, look));
    look();
  }, [now]);
  const book = useMemo(() => (past?.state === "ok" ? readAt(past.body) : now), [now, past]);
  const prompt = useMemo(() => (book?.total.bac ? judgePrompt(book, note) : null), [book, note]);
  const before = judgedAt(page.body, nth);

  const read = (texts: string[]) => {
    const best = texts.map(readAnswer).reduce((a, b) => (b.size > a.size ? b : a), new Map<JudgeKey, Verdict>());
    if (!best.size) return "青・黄・赤の評価が見つかりませんでした。答えの全体をコピーしたか確かめてください。";
    setFound(best);
    return "";
  };
  const missing = found ? KEYS.filter((k) => !found.has(k)).map(judgeName) : [];

  return (
    <Frame title="Copilotで工数管理表を評価する" onClose={onClose}>
      {!book || !prompt ? (
        <p>計画工数の入った工数管理表がまだ無いので、評価できません。</p>
      ) : past?.state === "loading" ? (
        <p role="status">{dayKey(book.basis)} の時点の進捗を取り出しています…</p>
      ) : !found ? (
        <Steps prompt={prompt} what={`${dayKey(book.basis)} 時点の指標と作業（担当の名前と金額は渡しません${past?.state === "failed" ? "。その日の進捗を取り出せなかったので、今の進捗です" : ""}）`} onAnswer={read}>
          <div class="copilot-row">
            <input class="copilot-note" value={note} placeholder="補足（例：来週から1人増える）" aria-label="評価の補足" onInput={(e) => setNote(e.currentTarget.value)} />
          </div>
        </Steps>
      ) : (
        <>
          <p>工数管理表のすぐ下に表で残し、表の上の指標にも色を出します。足した後も直せます。</p>
          {missing.length > 0 && <p role="alert">答えに評価の無い指標があります：{missing.join("・")}</p>}
          <dl class="judge-list">
            {KEYS.map((k) => {
              const v = found.get(k);
              return (
                v && (
                  <div key={k}>
                    <dt>
                      <b>{judgeName(k)}</b>
                      <span class={`judge-level ${COLOR[v.level]}`}>{v.level}</span>
                      {k !== "all" && <span class="muted">{termName(k)}</span>}
                    </dt>
                    <dd>{v.reason}</dd>
                  </div>
                )
              );
            })}
          </dl>
          {before && (
            <label>
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.currentTarget.checked)} />
              <span>前の評価（{dayKey(before.day)}）と入れ替える。外すと、前の評価の上に足します</span>
            </label>
          )}
          <div class="copilot-row">
            <button class="primary" onClick={() => onApply((body) => putJudge(body, nth, book, found, replace), "評価を足しました", `| 総合`)}>
              ページに足す
            </button>
            <button onClick={() => setFound(null)}>答えを貼り直す</button>
          </div>
        </>
      )}
    </Frame>
  );
}
