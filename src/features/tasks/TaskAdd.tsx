import { useRef, useState } from "preact/hooks";
import { isImeKey } from "../../kit/ime";
import { toast } from "../../kit/toast";
import { nameOf } from "../../kit/util";
import type { Page } from "../../../shared/types";
import { createPage, deletePage, reviseBody, state, TEMPLATE_FOLDER } from "../../store";
import { DueMenu } from "./DueMenu";
import { dueOf, withDue } from "../../../shared/due";
import { appendTask } from "../../../shared/tasks";

/** 足す先のページ（この端末だけ）。選んでいなければ「○○のやること」 */
const INTO_KEY = "tasks-into";
const ownTitle = () => `${nameOf(state.me)}のやること`;
const ownPage = () => [...state.pages.values()].find((p) => p.title === ownTitle() && p.folder !== TEMPLATE_FOLDER);

/** やることを1つ足す欄。ページを開かずに、決まったページの最後へ「- [ ] …」を書く。owner はだれの分か（空なら付けない） */
export function TaskAdd({ owner, onAdded }: { owner: string; onAdded: (page: Page) => void }) {
  const [text, setText] = useState("");
  const [due, setDue] = useState<Date | null>(null);
  const [into, setInto] = useState(() => localStorage.getItem(INTO_KEY) ?? "");
  const input = useRef<HTMLInputElement>(null);
  const own = ownPage();
  const picked = into ? state.pages.get(into) : undefined;
  const pages = [...new Set([picked, ...state.recent.map((r) => state.pages.get(r.id))])].filter((p) => !!p && p !== own && p.folder !== TEMPLATE_FOLDER).slice(0, 10);

  const add = () => {
    const words = text.trim();
    if (!words) return input.current?.focus();
    const who = owner && !/[@＠]/.test(words) ? ` @${nameOf(owner).replace(/\s+/g, "")}` : "";
    const line = due ? withDue(words + who, due) : words + who;
    const made = !picked && !own;
    const page = picked ?? own ?? createPage({ title: ownTitle() });
    const undo = reviseBody(page.id, appendTask(page.body, line));
    onAdded(page);
    toast(`「${page.title || "無題"}」に足しました`, {
      label: "取り消す",
      run: () => {
        if (!undo()) toast("その後に書き換わっているので、取り消せませんでした。ページを開いて消してください");
        else if (made) void deletePage(page.id);
      },
    });
    setText("");
    setDue(null);
    input.current?.focus();
  };

  return (
    <form
      class="task-add"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <input
        ref={input}
        class="task-add-text"
        value={text}
        placeholder="やることを足す"
        aria-label="足すやること"
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          // 変換の確定の Enter で足さない
          if (e.key === "Enter" && isImeKey(e)) e.preventDefault();
        }}
      />
      {text.trim() && (
        <div class="task-add-more">
          {!dueOf(text) && <DueMenu due={due} what={text.trim()} onPick={setDue} />}
          <select
            aria-label="足す先のページ"
            title="足す先のページ"
            value={picked?.id ?? ""}
            onChange={(e) => {
              setInto(e.currentTarget.value);
              localStorage.setItem(INTO_KEY, e.currentTarget.value);
            }}
          >
            <option value="">
              {ownTitle()}
              {own ? "" : "（新しいページ）"}
            </option>
            {pages.map((p) => p && <option key={p.id} value={p.id}>{p.title || "無題"}</option>)}
          </select>
          <button class="primary small">足す</button>
        </div>
      )}
    </form>
  );
}
