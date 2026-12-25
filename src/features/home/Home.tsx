import type { Page } from "../../../shared/types";
import { exportZip } from "../transfer/export";
import { navigate } from "../../kit/router";
import { getReferenceTick, pins, serverStatus, state } from "../../store";
import { useEffect, useMemo, useState } from "preact/hooks";
import { toRead } from "../reads/reads";
import { staleCounts } from "../review/Review";
import { countOver, countTasks, openTasks } from "../tasks/Tasks";
import { pickNotes } from "../transfer/importNotes";
import { currentFolder, newPage } from "../page/newPage";
import { modKey, nameOf, timeAgo } from "../../kit/util";
import { Icon } from "../../kit/icons";

const go = (e: MouseEvent, path: string) => {
  e.preventDefault();
  navigate(path);
};

function Row({ p }: { p: Page }) {
  return (
    <a class="row" href={`/p/${p.id}`} onClick={(e) => go(e, `/p/${p.id}`)}>
      <span class="row-icon">{pins.has(p.id) ? <Icon name="pin" size={15} filled /> : <Icon name="page" size={15} />}</span>
      <span class="row-title">{p.title || "無題"}</span>
      {p.folder && <span class="row-folder">{p.folder}</span>}
      <span class="row-meta">{timeAgo(p.updatedAt)}</span>
    </a>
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
  const stale = useMemo(staleCounts, [tick]);
  const asks = toRead();
  const recent = state.recent
    .map((r) => state.pages.get(r.id))
    .filter((p): p is Page => !!p)
    .slice(0, 8);
  // ワークスペースごとの一覧は左メニューにある。ここは最近の動きだけ
  const seen = new Set([...pinned, ...recent].map((p) => p.id));
  const updated = pages
    .filter((p) => !seen.has(p.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 30);

  return (
    <div class="home">
      {pages.length > 0 && <Greeting />}
      <ServerWarnings />
      {!pages.length && (
        <div class="empty-hero">
          <h1>ようこそ</h1>
          <p>
            <kbd>{modKey}K</kbd> でページを開く・作る。エディタの外なら <kbd>c</kbd> 一打で新規作成。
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
      {stale.all > 0 && (
        <a class="row tasks-link" href="/review" onClick={(e) => go(e, "/review")}>
          <span class="row-icon"><Icon name="clock" size={15} /></span>
          <span class="row-title">見直し</span>
          <span class="row-meta">{stale.due ? `見直しの時期 ${stale.due}件` : "見直しの時期のページはありません"}</span>
        </a>
      )}
      {asks.length > 0 && (
        <section>
          <h2>読んでほしいページ</h2>
          {asks.map((a) => {
            const p = state.pages.get(a.pageId);
            return p && <Row key={p.id} p={p} />;
          })}
        </section>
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
          {updated.map((p) => (
            <Row key={p.id} p={p} />
          ))}
          {pages.length > seen.size + updated.length && (
            <button class="ghost small" onClick={onOpenPalette}>
              ほかのページは左のワークスペースか {modKey}K で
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
