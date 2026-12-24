import { useEffect, useMemo, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { navigate, pageUrl } from "../../kit/router";
import { timeAgo } from "../../kit/util";
import { getReferenceTick, state, TEMPLATE_FOLDER } from "../../store";
import { parseQuery, searchBodies } from "../../store/search";
import { matcher } from "../search/domain/query";
import { onAsk, takeQuestion } from "./askNotes";
import { askPrompt, pack, rank, wordsOf } from "./domain/material";
import { PROMPT_PAGE_TITLE } from "./domain/prompts";
import { AskAndSave, useBudget } from "./SavePage";

/** 候補に出す数と、はじめから選んでおく数 */
const SHOW = 12;
const PICK = 6;
const HITS = 500;

/** 質問に関係しそうなページを探し、本文とリンクを添えて Copilot に渡す */
export function Ask() {
  const [question, setQuestion] = useState(takeQuestion);
  useEffect(() => onAsk(() => setQuestion((q) => takeQuestion() || q)), []);
  const { budget, field } = useBudget();
  const [found, setFound] = useState<{ ids: string[]; of: string }>({ ids: [], of: "" });
  /** 自分で選び直したページ */
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const tick = getReferenceTick("");
  const query = useMemo(() => parseQuery(question), [question]);
  const words = useMemo(() => wordsOf(query.text), [query]);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      const ok = matcher(query);
      const pages = [...state.pages.values()].filter((p) => p.folder !== TEMPLATE_FOLDER && p.title.trim() !== PROMPT_PAGE_TITLE && ok(p));
      void Promise.all(words.map((w) => searchBodies({ ...query, terms: [w.text] }, HITS))).then((hits) => live && setFound({ ids: rank(words, hits, pages).slice(0, SHOW), of: question }));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, words, tick]);

  const pages = found.ids.flatMap((id) => state.pages.get(id) ?? []);
  const isOn = (p: Page) => picked.get(p.id) ?? found.ids.indexOf(p.id) < PICK;
  const materials = useMemo(() => pack(pages.filter(isOn), words, budget), [found, picked, budget, tick]);
  const used = new Map(materials.map((m) => [m.page.id, m]));
  const ready = found.of === question && materials.length > 0;
  const prompt = ready ? askPrompt(query.text, materials.map(({ page, text }) => ({ title: page.title || "無題", url: pageUrl(page.id), updated: new Date(page.updatedAt).toLocaleDateString("ja-JP"), text }))) : null;

  return (
    <div class="home ask">
      <h1>ノートに質問する</h1>
      <p class="muted">関係しそうなページを探し、本文とリンクを質問に添えて Copilot に渡します。</p>
      <textarea
        class="ask-input"
        value={question}
        autoFocus
        rows={2}
        aria-label="質問"
        placeholder="例：本番の証明書を更新する手順は？"
        onInput={(e) => setQuestion(e.currentTarget.value)}
      />
      {words.length > 0 && found.of === question && !pages.length && <p role="status">関係しそうなページが見つかりませんでした。別の言葉で試してください。</p>}
      {question.trim() && !words.length && <p role="status">探す言葉を読み取れませんでした。知りたい物の名前を入れてください。</p>}
      {pages.length > 0 && (
        <section class="copilot-panel" aria-label="渡すページ">
          <div class="copilot-head">
            <b>渡すページ</b>
            {field}
          </div>
          {pages.map((p) => {
            const m = used.get(p.id);
            return (
              <div key={p.id} class="ask-row">
                <label>
                  <input type="checkbox" checked={isOn(p)} onChange={(e) => setPicked(new Map(picked).set(p.id, e.currentTarget.checked))} />
                  <span>
                    {p.title || "無題"}
                    <small class="muted">
                      {[p.folder, timeAgo(p.updatedAt), isOn(p) ? (m ? (m.whole ? "全文" : "関係する所だけ") : "量を超えるため渡しません") : ""].filter(Boolean).join("・")}
                    </small>
                  </span>
                </label>
                <a
                  href={`/p/${p.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`/p/${p.id}`);
                  }}
                >
                  開く
                </a>
              </div>
            );
          })}
          <AskAndSave prompt={prompt} title={query.text.slice(0, 60)} folder={query.folder} />
        </section>
      )}
      <p class="muted ask-tips">
        <code>in:開発</code> <code>更新:今月</code> を付けると、探す場所や時期を絞れます。
      </p>
    </div>
  );
}
