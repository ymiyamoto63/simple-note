import type * as preact from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { openAt } from "../../store/jump";
import { checkTask, currentNotebook, getReferenceTick, people, reviseBody, state } from "../../store";
import { isUnder } from "../../note/workspace";
import { byText } from "../../../shared/collate";
import { ownerFinder, sameName } from "../../../shared/people";
import { daysLeft, type Due, dueLabel, dueOf, withDue, withoutDue } from "../../../shared/due";
import { breakCombo, canMove, cheer, strike } from "../../kit/feel";
import { isMyTask, listDone, pageOwners, replaceLine, type Task, taskPages, tasksOf } from "../../../shared/tasks";
import { DueMenu } from "./DueMenu";
import { TaskAdd } from "./TaskAdd";
import { DayArt } from "./DayArt";
import { TaskCalendar } from "./TaskCalendar";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";
import { nameOf } from "../../kit/util";

type Group = { page: Page; tasks: Task[] };

/** 全ページの未完了のチェック */
export function openTasks(mine: boolean): Group[] {
  const names = mine ? people() : [];
  const out: Group[] = [];
  for (const page of taskPages(state.pages.values())) {
    let tasks = tasksOf(page);
    if (mine) tasks = tasks.filter((t) => isMyTask(t.raw, state.me, names));
    if (tasks.length) out.push({ page, tasks });
  }
  return out;
}
/** 誰の分を見るか。ほかは人の名前（名前は空白だけ・制御文字入りにはならない） */
const ME = "\u0001me";
const ALL = "";
const NOBODY = "\u0001nobody";
type Who = string;
const isOwned = (owners: string[], who: Who) => (who === NOBODY ? !owners.length : owners.some((o) => sameName(o, who)));

/** やることを担当者ごとに分ける。people は残りのある人（自分は「自分の分」で見られるので除く）と、最後に「担当なし」 */
function byOwner(all: Group[]) {
  const find = ownerFinder(people());
  const owners = new Map<Task, string[]>();
  const count = new Map<string, number>();
  for (const { page, tasks } of all) {
    const ofLine = pageOwners(page.body, find);
    for (const t of tasks) {
      const names = ofLine(t.raw);
      owners.set(t, names);
      for (const n of names.length ? names : [NOBODY]) if (n === NOBODY || !sameName(n, state.me)) count.set(n, (count.get(n) ?? 0) + 1);
    }
  }
  const nobody = count.get(NOBODY);
  count.delete(NOBODY);
  const named = [...count].map(([name, n]) => ({ name, n })).sort((a, b) => byText(a.name, b.name));
  return {
    // 名前の書かれたやることが1つも無ければ、絞り込みは出さない
    people: named.length && nobody ? [...named, { name: NOBODY, n: nobody }] : named,
    of: (who: Who): Group[] => all.map((g) => ({ page: g.page, tasks: g.tasks.filter((t) => isOwned(owners.get(t) ?? [], who)) })).filter((g) => g.tasks.length),
  };
}

/** 期限を過ぎた件数 */
export const countOver = (groups: Group[]) => groups.reduce((n, g) => n + g.tasks.filter((t) => isOver(dueOf(t.text))).length, 0);
const isOver = (due: Due | null) => !!due && daysLeft(due.at) < 0;
export const countTasks = (groups: Group[]) => groups.reduce((n, g) => n + g.tasks.length, 0);

/** 自分の分を全部終えた日（この端末だけ）。同じ日に開き直しても、その日の一枚を見られる */
/** 一覧とカレンダーのどちらで見るか（この端末だけ） */
const VIEW_KEY = "tasks-view";
const VIEW_EVENT = "tasks-view";
const ZERO_KEY = "tasks-zero";
const today = () => new Date().toDateString();

/** 一度に並べる件数。会議の宿題がたまっていても描画を軽く保つ */
const SHOW = 200;
const keyOf = (pageId: string, t: Task) => `${pageId}:${t.line}:${t.raw}`;

/** カレンダーの見え方で開く（検索欄から） */
export function openCalendar() {
  localStorage.setItem(VIEW_KEY, "calendar");
  navigate("/tasks");
  dispatchEvent(new Event(VIEW_EVENT)); // もう開いている時
}

/** やること一覧。本文の「- [ ]」を集めて見せるだけで、別のデータは持たない */
export function Tasks() {
  const tick = getReferenceTick("");
  const everyone = useMemo(() => openTasks(false), [tick]);
  const everyMine = useMemo(() => openTasks(true), [tick]);
  // ノートブックを見ている間は、その中の分だけから始める
  const book = currentNotebook();
  /** ノートブックの外も出すと選んだノートブック。切り替えると、また中だけに戻る */
  const [wideIn, setWideIn] = useState<string | null>(null);
  const only = book !== null && wideIn !== book ? book : null;
  const all = useMemo(() => everyone.filter((g) => !only || isUnder(g.page.folder, only)), [everyone, only]);
  const mine = useMemo(() => everyMine.filter((g) => !only || isUnder(g.page.folder, only)), [everyMine, only]);
  const [who, setWho] = useState<Who>(() => (countTasks(mine) > 0 ? ME : ALL));
  const onlyMine = who === ME;
  const { people: others, of } = useMemo(() => byOwner(all), [all]);
  const [calendar, setCalendar] = useState(() => localStorage.getItem(VIEW_KEY) === "calendar");
  const show = (cal: boolean) => {
    localStorage.setItem(VIEW_KEY, cal ? "calendar" : "list");
    setCalendar(cal);
  };
  useEffect(() => {
    const on = () => setCalendar(true);
    addEventListener(VIEW_EVENT, on);
    return () => removeEventListener(VIEW_EVENT, on);
  }, []);
  const [limit, setLimit] = useState(SHOW);
  /** ここで完了にした分。押し間違えてもその場で戻せるよう、画面を離れるまで残す */
  const [done, setDone] = useState(new Map<string, { pageId: string; task: Task; mine: boolean; owners: string[] }>());
  // 完了にするとページの更新日時が変わるので、並びは開いた時のまま動かさない
  const [order] = useState(() => new Map([...state.pages.values()].map((p) => [p.id, p.updatedAt])));

  const groups = useMemo(() => {
    const byPage = new Map((onlyMine ? mine : who === ALL ? all : of(who)).map((g) => [g.page.id, { page: g.page, tasks: [...g.tasks] }]));
    for (const d of done.values()) {
      const page = state.pages.get(d.pageId);
      if (!page || (only && !isUnder(page.folder, only)) || !(onlyMine ? d.mine : who === ALL || isOwned(d.owners, who))) continue;
      const g = byPage.get(d.pageId) ?? { page, tasks: [] };
      if (!g.tasks.some((t) => keyOf(page.id, t) === keyOf(page.id, d.task))) g.tasks.push(d.task);
      byPage.set(d.pageId, g);
    }
    for (const g of byPage.values()) g.tasks.sort((a, b) => a.line - b.line);
    const at = (p: Page) => order.get(p.id) ?? p.updatedAt;
    return [...byPage.values()].sort((a, b) => at(b.page) - at(a.page));
  }, [all, mine, of, who, done, only]);

  const gone = (page: Page) => toast("この行はほかの人が書き換えました。ページを開いて確かめてください", { label: "開く", run: () => openAt(page.id, {}) });
  const changeDue = (page: Page, task: Task, at: Date | null) => {
    const body = replaceLine(state.pages.get(page.id)?.body ?? "", task.line, task.raw, withDue(task.raw, at));
    if (body === null) return gone(page);
    const undo = reviseBody(page.id, body, { auto: true });
    toast(at ? `期限を${dueLabel(at)}にしました` : "期限をなくしました", { label: "元に戻す", run: () => undo() || toast("その後に書き換わっているので、戻せませんでした") });
  };

  const flip = (page: Page, task: Task, box: HTMLElement) => {
    const key = keyOf(page.id, task);
    const wasDone = done.has(key);
    if (!checkTask(page.id, task, !wasDone)) return gone(page);
    if (!wasDone) {
      strike(box.parentElement?.querySelector(".task-label"));
      cheer(box.getBoundingClientRect(), listDone(state.pages.get(page.id)?.body ?? "", task.line));
    } else breakCombo();
    const next = new Map(done);
    if (wasDone) next.delete(key);
    else next.set(key, { pageId: page.id, task, mine: isMyTask(task.raw, state.me, people()), owners: pageOwners(page.body, ownerFinder(people()))(task.raw) });
    setDone(next);
  };

  // 期限のあるものを先に、近い順で。無いものはページごとに並べる
  const now = new Date();
  const items = groups.flatMap(({ page, tasks }) => tasks.map((task) => ({ page, task, due: dueOf(task.text, now)?.at ?? null })));
  const dated = items.flatMap((x) => (x.due ? [{ ...x, due: x.due }] : [])).sort((a, b) => +a.due - +b.due);
  const within = (from: number, to: number) => dated.filter((x) => daysLeft(x.due, now) >= from && daysLeft(x.due, now) <= to);
  const sections: { key: string; head: preact.ComponentChildren; items: typeof items; byDue: boolean }[] = [
    { key: "over", head: "期限切れ", items: within(-Infinity, -1), byDue: true },
    { key: "today", head: "今日", items: within(0, 0), byDue: true },
    { key: "week", head: "7日以内", items: within(1, 7), byDue: true },
    { key: "later", head: "それより先", items: within(8, Infinity), byDue: true },
    ...groups.map(({ page }) => ({
      key: page.id,
      head: (
        <>
          <a
            href={`/p/${page.id}`}
            onClick={(e: MouseEvent) => {
              e.preventDefault();
              openAt(page.id, {});
            }}
          >
            {page.title || "無題"}
          </a>
          {page.folder && <span class="row-folder">{page.folder}</span>}
        </>
      ),
      items: items.filter((x) => x.page === page && !x.due),
      byDue: false,
    })),
  ];

  // 自分の分を全部終えたら、余韻と、押し間違いをその場で戻せる間を少し置いて一覧を片付け、今日の一枚を出す。終えた分はボタンで見直せる
  const doneMine = [...done.values()].filter((d) => d.mine).length;
  const mineZero = onlyMine && !countTasks(everyMine);
  const finished = mineZero && doneMine > 0;
  const [tidied, setTidied] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!finished) return setTidied(false);
    localStorage.setItem(ZERO_KEY, today());
    let gone: Animation | undefined;
    const t = setTimeout(() => {
      const end = () => setTidied(true);
      if (!list.current || !canMove()) return end();
      gone = list.current.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-8px)" }], { duration: 250, easing: "ease-in", fill: "forwards" });
      gone.onfinish = end;
    }, 1200);
    return () => {
      clearTimeout(t);
      gone?.cancel();
    };
  }, [finished]);
  const art = mineZero && (finished ? tidied : localStorage.getItem(ZERO_KEY) === today());

  const row = ({ page, task: t, due }: (typeof items)[number], byDue: boolean) => {
    const checked = done.has(keyOf(page.id, t));
    const text = due ? withoutDue(t.text, now) || t.text : t.text;
    return (
      <div class={"task" + (checked ? " is-done" : "")} key={keyOf(page.id, t)}>
        <button class={"cm-task" + (checked ? " is-checked" : "")} role="checkbox" aria-checked={checked} aria-label={text} onClick={(e) => flip(page, t, e.currentTarget)} />
        <button class="task-text" title="このやることが書いてある場所を開く" onClick={() => openAt(page.id, checked ? {} : { line: t.raw })}>
          <span class="task-label">{text}</span>
          {byDue && <span class="task-page">{page.title || "無題"}</span>}
        </button>
        {checked ? due && <span class="task-due">{dueLabel(due, now)}</span> : <DueMenu due={due} what={text} onPick={(at) => changeDue(page, t, at)} />}
      </div>
    );
  };

  let left = limit;
  const total = items.length;
  const tab = (value: Who, label: string, n: number) => (
    <button class={who === value ? "is-on" : ""} aria-pressed={who === value} onClick={() => setWho(value)}>
      {label}
      <span class="count">{n}</span>
    </button>
  );
  return (
    <div class="home tasks">
      <div class="tasks-head">
        <h1>やること</h1>
        <div class="tasks-filter">
          {book && (
            <div class="seg seg-book" role="group" aria-label="ノートブックで絞る">
              <button class={only ? "is-on" : ""} aria-pressed={!!only} title={`ノートブック「${book}」の中だけ`} onClick={() => setWideIn(null)}>
                {book}
              </button>
              <button class={only ? "" : "is-on"} aria-pressed={!only} onClick={() => setWideIn(book)}>
                全部の場所
              </button>
            </div>
          )}
          <div class="seg" role="group" aria-label="見え方">
            <button class={calendar ? "" : "is-on"} aria-pressed={!calendar} onClick={() => show(false)}>
              一覧
            </button>
            <button class={calendar ? "is-on" : ""} aria-pressed={calendar} onClick={() => show(true)}>
              カレンダー
            </button>
          </div>
          <div class="seg" role="group" aria-label="表示する範囲">
            {tab(ME, "自分の分", countTasks(mine))}
            {tab(ALL, "すべて", countTasks(all))}
          </div>
          {(others.length > 0 || (who !== ME && who !== ALL)) && (
            <select class={"who" + (who === ME || who === ALL ? "" : " is-on")} aria-label="人で絞る" value={who === ME ? ALL : who} onChange={(e) => setWho(e.currentTarget.value)}>
              <option value={ALL}>人で絞る</option>
              {who !== ME && who !== ALL && !others.some((o) => o.name === who) && <option value={who}>{who === NOBODY ? "担当なし" : who}（0）</option>}
              {others.map((o) => (
                <option key={o.name} value={o.name}>
                  {o.name === NOBODY ? "担当なし" : nameOf(o.name)}（{o.n}）
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      <TaskAdd owner={who === NOBODY ? "" : who === ME || who === ALL ? state.me : who} onAdded={(page) => only && !isUnder(page.folder, only) && setWideIn(only)} />
      {art && (
        <div class="tasks-zero" role="status">
          <DayArt date={now} />
          <p>
            <b>自分の分は、全部終わりました</b>
            <span class="muted">
              {now.getMonth() + 1}月{now.getDate()}日の一枚
            </span>
          </p>
          {finished && (
            <button class="ghost small" onClick={() => setTidied(false)}>
              終えた{doneMine}件を見る
            </button>
          )}
        </div>
      )}
      {calendar && !art && <TaskCalendar items={dated.map((x) => ({ ...x, text: withoutDue(x.task.text, now) || x.task.text, done: done.has(keyOf(x.page.id, x.task)) }))} undated={items.length - dated.length} row={(x) => row(x, true)} />}
      {!art && !calendar && <div ref={list}>{sections.map((sec) => {
        const shown = sec.items.slice(0, Math.max(0, left));
        left -= shown.length;
        if (!shown.length) return null;
        return (
          <section key={sec.key} class={sec.key === "over" ? "is-over" : ""}>
            <h2>{sec.head}</h2>
            {shown.map((x) => row(x, sec.byDue))}
          </section>
        );
      })}</div>}
      {!art && !calendar && total > limit && (
        <button class="ghost small" onClick={() => setLimit(limit + SHOW)}>
          続きを表示（あと {total - limit} 件）
        </button>
      )}
      {!art && !calendar && !total && (
        <p class="muted tasks-empty">
          {only && countTasks(onlyMine ? everyMine : everyone) > 0
            ? `ノートブック「${only}」の中には、残っていません。「全部の場所」で、ほかの分も見られます。`
            : onlyMine
            ? `自分の分はありません。本文のチェックリストに「@${state.me ? nameOf(state.me).replace(/\s+/g, "") : "名前"}」と書くと、ここに出ます。`
            : who !== ALL
              ? `${who === NOBODY ? "担当の決まっていない" : `${nameOf(who)}さんの`}やることは残っていません。`
              : "未完了のチェックはありません。本文に「- [ ] 」で書いた項目がここに集まります。"}
        </p>
      )}
    </div>
  );
}
