import { useState } from "preact/hooks";
import { navigate } from "../../kit/router";
import { createPage, state } from "../../store";
import { toast } from "../../kit/toast";
import { newNoteBody } from "../../note/newNote";
import { cleanAnswer, localLinks } from "./domain/answer";
import { Steps } from "./Steps";

const BUDGET_KEY = "copilot-budget";
const BUDGETS = [8000, 16000, 32000];
/** 材料をどれだけ渡すか。会社の Copilot に貼れる量に合わせて選び、この端末に覚える */
export function useBudget() {
  const [budget, set] = useState(() => {
    const saved = Number(localStorage.getItem(BUDGET_KEY));
    return BUDGETS.includes(saved) ? saved : 8000;
  });
  const field = (
    <label class="copilot-field" title="Copilot に長くて貼れない時は減らし、答えに材料が足りない時は増やします">
      渡す量
      <select
        value={budget}
        onChange={(e) => {
          const n = Number(e.currentTarget.value);
          localStorage.setItem(BUDGET_KEY, String(n));
          set(n);
        }}
      >
        {BUDGETS.map((n) => (
          <option key={n} value={n}>
            約{n.toLocaleString()}字
          </option>
        ))}
      </select>
    </label>
  );
  return { budget, field };
}

/** 渡して、答えを新しいページに残す */
export function AskAndSave({ prompt, title, folder }: { prompt: string | null; title: string; folder: string | null }) {
  const save = (texts: string[]) => {
    const body = localLinks(cleanAnswer(texts[0] ?? ""), (id) => state.pages.get(id)?.title);
    if (!body) return "答えが空でした。もう一度コピーしてください。";
    const page = createPage({ title, folder, body: `${newNoteBody()}${body}\n` });
    navigate(`/p/${page.id}`);
    toast("答えを新しいページにしました。中身を確かめてください");
    return "";
  };
  return (
    <>
      <Steps prompt={prompt} what={prompt ? `${prompt.length.toLocaleString()}字` : ""} onAnswer={save} />
      <p class="muted">答えをノートに残したい時だけ、2 に貼ってください。新しいページになります。</p>
    </>
  );
}
