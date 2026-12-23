import { useMemo, useState } from "preact/hooks";
import type { Page } from "../../shared/types";
import { openAt } from "../lib/jump";
import { checkTask, getReferenceTick, people, state, TEMPLATE_FOLDER } from "../lib/store";
import { burst, strike } from "../lib/feel";
import { isMyTask, listDone, type Task, tasksOf } from "../lib/tasks";
import { Icon } from "./icons";
import { toast } from "./toast";
import { nameOf } from "./util";

type Group = { page: Page; tasks: Task[] };

/** 全ページの未完了のチェック。テンプレートは除く */
export function openTasks(mine: boolean): Group[] {
  const names = mine ? people() : [];
  const out: Group[] = [];
  for (const page of state.pages.values()) {
    if (page.folder === TEMPLATE_FOLDER) continue;
    let tasks = tasksOf(page);
    if (mine) tasks = tasks.filter((t) => isMyTask(t.raw, state.me, names));
    if (tasks.length) out.push({ page, tasks });
  }
  return out;
}
export const countTasks = (groups: Group[]) => groups.reduce((n, g) => n + g.tasks.length, 0);

/** 一度に並べる件数。会議の宿題がたまっていても描画を軽く保つ */
const SHOW = 200;
const keyOf = (pageId: string, t: Task) => `${pageId}:${t.line}:${t.raw}`;

/** やること一覧。本文の「- [ ]」を集めて見せるだけで、別のデータは持たない */
export function Tasks() {
  const tick = getReferenceTick("");
  const all = useMemo(() => openTasks(false), [tick]);
  const mine = useMemo(() => openTasks(true), [tick]);
  const [onlyMine, setOnlyMine] = useState(() => countTasks(mine) > 0);
  const [limit, setLimit] = useState(SHOW);
  /** ここで完了にした分。押し間違えてもその場で戻せるよう、画面を離れるまで残す */
  const [done, setDone] = useState(new Map<string, { pageId: string; task: Task; mine: boolean }>());
  // 完了にするとページの更新日時が変わるので、並びは開いた時のまま動かさない
  const [order] = useState(() => new Map([...state.pages.values()].map((p) => [p.id, p.updatedAt])));

  const groups = useMemo(() => {
    const byPage = new Map((onlyMine ? mine : all).map((g) => [g.page.id, { page: g.page, tasks: [...g.tasks] }]));
    for (const d of done.values()) {
      const page = state.pages.get(d.pageId);
      if (!page || (onlyMine && !d.mine)) continue;
      const g = byPage.get(d.pageId) ?? { page, tasks: [] };
      if (!g.tasks.some((t) => keyOf(page.id, t) === keyOf(page.id, d.task))) g.tasks.push(d.task);
      byPage.set(d.pageId, g);
    }
    for (const g of byPage.values()) g.tasks.sort((a, b) => a.line - b.line);
    const at = (p: Page) => order.get(p.id) ?? p.updatedAt;
    return [...byPage.values()].sort((a, b) => at(b.page) - at(a.page));
  }, [all, mine, onlyMine, done]);

  const flip = (page: Page, task: Task, box: HTMLElement) => {
    const key = keyOf(page.id, task);
    const wasDone = done.has(key);
    if (!checkTask(page.id, task, !wasDone)) {
      toast("この行はほかの人が書き換えました。ページを開いて確かめてください", { label: "開く", run: () => openAt(page.id, {}) });
      return;
    }
    if (!wasDone) {
      strike(box.parentElement?.querySelector(".task-label"));
      if (listDone(state.pages.get(page.id)?.body ?? "", task.line)) burst(box.getBoundingClientRect());
    }
    const next = new Map(done);
    if (wasDone) next.delete(key);
    else next.set(key, { pageId: page.id, task, mine: isMyTask(task.raw, state.me, people()) });
    setDone(next);
  };

  let left = limit;
  const total = countTasks(groups);
  const tab = (value: boolean, label: string, n: number) => (
    <button class={onlyMine === value ? "is-on" : ""} aria-pressed={onlyMine === value} onClick={() => setOnlyMine(value)}>
      {label}
      <span class="count">{n}</span>
    </button>
  );
  return (
    <div class="home tasks">
      <div class="tasks-head">
        <h1>やること</h1>
        <div class="seg" role="group" aria-label="表示する範囲">
          {tab(true, "自分の分", countTasks(mine))}
          {tab(false, "すべて", countTasks(all))}
        </div>
      </div>
      {groups.map(({ page, tasks }) => {
        const shown = tasks.slice(0, Math.max(0, left));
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
            </h2>
            {shown.map((t) => {
              const checked = done.has(keyOf(page.id, t));
              return (
                <div class={"task" + (checked ? " is-done" : "")} key={keyOf(page.id, t)}>
                  <button class={"cm-task" + (checked ? " is-checked" : "")} role="checkbox" aria-checked={checked} aria-label={t.text} onClick={(e) => flip(page, t, e.currentTarget)} />
                  <button class="task-text" title="このやることが書いてある場所を開く" onClick={() => openAt(page.id, checked ? {} : { line: t.raw })}>
                    <span class="task-label">{t.text}</span>
                  </button>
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
        <p class="muted tasks-empty">
          {onlyMine
            ? `自分の分はありません。本文のチェックリストに「@${state.me ? nameOf(state.me).replace(/\s+/g, "") : "名前"}」と書くと、ここに出ます。`
            : "未完了のチェックはありません。本文に「- [ ] 」で書いた項目がここに集まります。"}
        </p>
      )}
    </div>
  );
}
