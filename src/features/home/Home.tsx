import type { Page } from "../../../shared/types";
import { exportZip } from "../transfer/export";
import { navigate } from "../../kit/router";
import { getReferenceTick, pins, serverStatus, state } from "../../store";
import { useEffect, useMemo, useState } from "preact/hooks";
import { countOver, countTasks, openTasks } from "../tasks/Tasks";
import { pickNotes } from "../transfer/importNotes";
import { currentFolder, newPage } from "../page/newPage";
import { combo, nameOf, timeAgo } from "../../kit/util";
import { groupUpdates } from "./domain/updates";
import { Icon } from "../../kit/icons";

const go = (e: MouseEvent, path: string) => {
  e.preventDefault();
  navigate(path);
};

function Row({ p, who = false, place = true }: { p: Page; who?: boolean; place?: boolean }) {
  return (
    <a class={"row" + (place && p.folder ? " has-place" : "")} href={`/p/${p.id}`} onClick={(e) => go(e, `/p/${p.id}`)}>
      <span class="row-icon">{pins.has(p.id) ? <Icon name="pin" size={15} filled /> : <Icon name="page" size={15} />}</span>
      <span class="row-title">{p.title || "無題"}</span>
      {place && p.folder && <span class="row-folder">{p.folder}</span>}
      <span class="row-meta">{who && `${nameOf(p.updatedBy)}・`}{timeAgo(p.updatedAt)}</span>
    </a>
  );
}

/** 同じワークスペースで続いた更新。押すと、その場でページが並ぶ */
function GroupRow({ folder, pages }: { folder: string; pages: Page[] }) {
  const [open, setOpen] = useState(false);
  const people = [...new Set(pages.map((p) => nameOf(p.updatedBy)))];
  const [newest] = pages;
  return (
    <>
      <button class={"row row-group" + (open ? " is-open" : "")} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="row-icon"><Icon name="chevron" size={15} /></span>
        <span class="row-title">{folder} の{pages.length}ページ</span>
        <span class="row-meta">{people[0]}{people.length > 1 && `ほか${people.length - 1}人`}{newest && `・${timeAgo(newest.updatedAt)}`}</span>
      </button>
      {open && <div class="row-children">{pages.map((p) => <Row key={p.id} p={p} who place={false} />)}</div>}
    </>
  );
}

const WEEK = "日月火水木金土";

/** 時間帯のあいさつと今日の日付。名前はプロファイルの物 */
function Greeting() {
  const d = new Date();
  const h = d.getHours();
  const hello = h >= 5 && h < 11 ? "おはようございます" : h >= 11 && h < 18 ? "こんにちは" : "こんばんは";
  const name = state.me ? nameOf(state.me) : "";
  return (
    <header class="greeting">
      <p class="greeting-date">
        {d.getMonth() + 1}月{d.getDate()}日（{WEEK[d.getDay()]}）
      </p>
      <h1>
        {hello}
        {name && `、${name}さん`}
      </h1>
    </header>
  );
}

/** バックアップの失敗など、誰かが気付いて管理者に伝えてほしい時だけ出す。普段は何も出ない */
function ServerWarnings() {
  const [warnings, set] = useState<string[]>([]);
  useEffect(() => {
    serverStatus().then(
      (s) => set(s?.warnings ?? []),
      () => {},
    );
  }, []);
  if (!warnings.length) return null;
  return (
    <a class="status-warn" href="/settings" onClick={(e) => go(e, "/settings")}>
      {warnings.join("。")}。管理者に知らせてください。
    </a>
  );
}

export function Home({ onOpenPalette }: { onOpenPalette: () => void }) {
  const pages = [...state.pages.values()];
  const pinned = pages.filter((p) => pins.has(p.id));
  const tick = getReferenceTick("");
  const [myTasks, allTasks, overdue] = useMemo(() => {
    const mine = openTasks(true);
    return [countTasks(mine), countTasks(openTasks(false)), countOver(mine)];
  }, [tick]);
  const recent = state.recent
    .map((r) => state.pages.get(r.id))
    .filter((p): p is Page => !!p)
    .slice(0, 8);
  // ワークスペースごとの一覧は左メニューにある。ここは最近の動きだけ
  const seen = new Set([...pinned, ...recent].map((p) => p.id));
  const updated = pages
    .filter((p) => !seen.has(p.id))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const updates = groupUpdates(updated, 30);
  const listed = updates.reduce((n, u) => n + (u.kind === "page" ? 1 : u.pages.length), 0);

  return (
    <div class="home">
      {pages.length > 0 && <Greeting />}
      <ServerWarnings />
      {!pages.length && (
        <div class="empty-hero">
          <h1>ようこそ</h1>
          <p>
            <kbd>{combo("K")}</kbd> でページを開く・作る。エディタの外なら <kbd>c</kbd> 一打で新規作成。
          </p>
          <button class="primary" onClick={() => newPage("", currentFolder())}>
            最初のページを作る
          </button>
          <p class="empty-help">
            <button class="ghost small" onClick={() => pickNotes(null)}>
              Markdownを取り込む（.md・zip）
            </button>
          </p>
          <p class="empty-help">
            <a href="/help" onClick={(e) => go(e, "/help")}>
              使い方を見る
            </a>
          </p>
        </div>
      )}
      {pages.length > 0 && (
        <a class="row tasks-link" href="/tasks" onClick={(e) => go(e, "/tasks")}>
          <span class="row-icon"><Icon name="check" size={15} /></span>
          <span class="row-title">やること</span>
          {overdue > 0 && <span class="task-due is-over">期限切れ {overdue}件</span>}
          <span class="row-meta">{myTasks ? `自分の分 ${myTasks}件` : allTasks ? `未完了 ${allTasks}件` : "未完了はありません"}</span>
        </a>
      )}
      {pinned.length > 0 && (
        <section>
          <h2>ピン留め</h2>
          {pinned.map((p) => (
            <Row key={p.id} p={p} />
          ))}
        </section>
      )}
      {recent.length > 0 && (
        <section>
          <h2>最近開いた</h2>
          {recent.map((p) => (
            <Row key={p.id} p={p} />
          ))}
        </section>
      )}
      {updated.length > 0 && (
        <section>
          <h2>最近更新されたページ</h2>
          {updates.map((u) => (u.kind === "page" ? <Row key={u.page.id} p={u.page} who /> : <GroupRow key={u.key} folder={u.folder} pages={u.pages} />))}
          {updated.length > listed && (
            <button class="ghost small" onClick={onOpenPalette}>
              ほかのページは左のワークスペースか {combo("K")} で
            </button>
          )}
        </section>
      )}
      {/* ゴミ箱・使い方・設定は左メニューの下にある */}
      <footer class="home-foot">
        <button class="ghost small" onClick={() => exportZip(state.pages.values())}>
          すべてMarkdownでダウンロード（zip）
        </button>
        <button class="ghost small" title="Notion などから書き出した .md や .zip を選びます" onClick={() => pickNotes(null)}>
          Markdownを取り込む（.md・zip）
        </button>
        <a class="muted" href="/profile" title="プロファイルを見る・変える" onClick={(e) => go(e, "/profile")}>
          {state.me}
        </a>
      </footer>
    </div>
  );
}
