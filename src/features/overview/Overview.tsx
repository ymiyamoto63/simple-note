import type { ComponentChildren } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { addCommands } from "../../kit/commands";
import { Icon } from "../../kit/icons";
import { navigate } from "../../kit/router";
import { nameOf, timeAgo } from "../../kit/util";
import { ancestors } from "../../../shared/frontmatter";
import { isUnder, lastName, MINUTES_FOLDER, summaryPath } from "../../note/workspace";
import { getReferenceTick, getWorkspaceTick, state, workspaces } from "../../store";
import { openAt } from "../../store/jump";
import { type Decision, decisionsOf } from "../decisions/domain/decisions";
import { newPage } from "../page/newPage";
import { daysLeft, dueLabel, dueOf, withoutDue } from "../../../shared/due";
import { openTasks } from "../tasks/Tasks";
import { watchAction } from "../workspace/watch";
import { TeamsTalks } from "../teams/TeamsTalks";

const Digest = lazy(() => import("../copilot/Digest").then((m) => ({ default: m.Digest })));
const FEW = 5;

const go = (e: MouseEvent, path: string) => {
  e.preventDefault();
  navigate(path);
};

/** 見出しと、初めの数件。残りは押すとその場に出る */
function Part<T>({ title, items, row, empty }: { title: string; items: T[]; row: (item: T) => ComponentChildren; empty?: string }) {
  const [all, setAll] = useState(false);
  if (!items.length && !empty) return null;
  return (
    <section>
      <h2>
        {title}
        {items.length > 0 && <span class="count">{items.length}</span>}
      </h2>
      {items.length ? (all ? items : items.slice(0, FEW)).map(row) : <p class="muted">{empty}</p>}
      {!all && items.length > FEW && (
        <button class="ghost small" onClick={() => setAll(true)}>
          あと {items.length - FEW} 件を見る
        </button>
      )}
    </section>
  );
}

/** ワークスペースのまとめ。中のページ（入れ子も含む）から、最近の更新・やること・未決・決定を集めて1画面で見せる */
export function Overview({ path }: { path: string }) {
  const tick = getReferenceTick("");
  const { pages, tasks, open, decided, children } = useMemo(() => {
    const pages = [...state.pages.values()].filter((p) => isUnder(p.folder, path)).sort((a, b) => b.updatedAt - a.updatedAt);
    const tasks = openTasks(false)
      .filter((g) => isUnder(g.page.folder, path))
      .flatMap(({ page, tasks }) => tasks.map((task) => ({ page, task, due: dueOf(task.text)?.at ?? null })))
      // 期限の近い順。期限の無い物は後ろへ
      .sort((a, b) => (+(a.due ?? 0) || Number.MAX_VALUE) - (+(b.due ?? 0) || Number.MAX_VALUE));
    const marks = [...pages].sort((a, b) => b.createdAt - a.createdAt).flatMap((page) => decisionsOf(page).map((d) => ({ page, d })));
    const depth = path.split("/").length + 1;
    return {
      pages,
      tasks,
      open: marks.filter((m) => m.d.kind === "open"),
      decided: marks.filter((m) => m.d.kind === "decided"),
      children: workspaces().filter((ws) => isUnder(ws, path) && ws.split("/").length === depth),
    };
  }, [tick, getWorkspaceTick(), path]);
  const [digest, setDigest] = useState(false);
  useEffect(() => addCommands(() => [{ label: "近況をまとめる", keys: "copilot digest きんきょう 週報 しゅうほう 引き継ぎ AI", hint: "Copilot", run: () => setDigest(true) }]), []);
  const watch = watchAction(path);
  useEffect(() => addCommands(() => [{ ...watchAction(path), keys: "watch みまもる 見守る 通知 お知らせ", hint: lastName(path) }]), [path]);
  const mark = ({ page, d }: { page: Page; d: Decision }) => (
    <button class="overview-row" title="書いてある場所を開く" onClick={() => openAt(page.id, { line: d.raw })}>
      <span class="overview-text">{d.text}</span>
      <span class="row-meta">{page.title || "無題"}</span>
    </button>
  );
  const over = tasks.filter((t) => t.due && daysLeft(t.due) < 0).length;

  return (
    <div class="home overview">
      <nav class="overview-path" aria-label="上のワークスペース">
        {ancestors(path)
          .slice(0, -1)
          .map((ws) => (
            <a key={ws} href={summaryPath(ws)} onClick={(e) => go(e, summaryPath(ws))}>
              {lastName(ws)} ›
            </a>
          ))}
      </nav>
      <div class="overview-head">
        <h1>{lastName(path)}</h1>
        <button class={"ghost small watch" + (watch.on ? " is-on" : "")} title={watch.on ? watch.label : "中のページが増えたり更新されたりしたら、右上のベルでお知らせします（自分だけ）"} onClick={watch.run}>
          <Icon name="bell" size={14} />
          {watch.on ? "見守り中" : "見守る"}
        </button>
        {pages.length > 0 && (
          <button class="ghost small" title="最近の更新・やること・未決を Copilot に渡して、週報や引き継ぎの文章にします" aria-expanded={digest} onClick={() => setDigest(!digest)}>
            <Icon name="sparkle" size={14} />
            近況をまとめる
          </button>
        )}
        {isUnder(path, MINUTES_FOLDER) && (
          <button class="ghost small" title="Teams の会議の要約を貼ると、日付と宿題のそろった議事録ページになります" onClick={() => navigate("/minutes")}>
            Teamsの要約から作る
          </button>
        )}
        <button class="ghost small" onClick={() => newPage("", path)}>
          <Icon name="plus" size={14} />
          ページを作る
        </button>
      </div>
      {digest && (
        <Suspense fallback={null}>
          <Digest workspace={path} pages={pages} tasks={tasks} open={open} decided={decided} onClose={() => setDigest(false)} />
        </Suspense>
      )}
      {children.length > 0 && (
        <p class="overview-children">
          {children.map((ws) => (
            <a key={ws} class="row-folder" href={summaryPath(ws)} onClick={(e) => go(e, summaryPath(ws))}>
              {lastName(ws)}
            </a>
          ))}
        </p>
      )}
      <Part
        title={over ? `残っているやること（期限切れ ${over}件）` : "残っているやること"}
        items={tasks}
        empty={pages.length ? "残っているやることはありません。" : undefined}
        row={({ page, task, due }) => (
          <button class="overview-row" key={`${page.id}:${task.line}`} title="書いてある場所を開く" onClick={() => openAt(page.id, { line: task.raw })}>
            <span class="overview-text">{due ? withoutDue(task.text) || task.text : task.text}</span>
            {due && <span class={"task-due" + (daysLeft(due) < 0 ? " is-over" : daysLeft(due) <= 1 ? " is-soon" : "")}>{dueLabel(due)}</span>}
            <span class="row-meta">{page.title || "無題"}</span>
          </button>
        )}
      />
      <Part title="未決" items={open} row={mark} />
      <Part title="決まったこと" items={decided} row={mark} />
      <Part
        title="最近の更新"
        items={pages}
        empty="このワークスペースには、まだページがありません。"
        row={(p) => (
          <a key={p.id} class="row" href={`/p/${p.id}`} onClick={(e) => go(e, `/p/${p.id}`)}>
            <span class="row-icon"><Icon name="page" size={15} /></span>
            <span class="row-title">{p.title || "無題"}</span>
            {p.folder && p.folder !== path && <span class="row-folder">{p.folder.slice(path.length + 1)}</span>}
            <span class="row-meta">
              {nameOf(p.updatedBy)}・{timeAgo(p.updatedAt)}
            </span>
          </a>
        )}
      />
      <TeamsTalks folder={path} />
    </div>
  );
}
