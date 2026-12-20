import type { Page } from "../../shared/types";
import { exportZip } from "../lib/export";
import { navigate } from "../lib/router";
import { state } from "../lib/store";
import { newPage } from "./App";
import { modKey, timeAgo } from "./util";

const go = (e: MouseEvent, path: string) => {
  e.preventDefault();
  navigate(path);
};

function Row({ p }: { p: Page }) {
  return (
    <a class="row" href={`/p/${p.id}`} onClick={(e) => go(e, `/p/${p.id}`)}>
      <span class="row-title">{p.title || "無題"}</span>
      {p.folder && <span class="row-meta">{p.folder}</span>}
      <span class="row-meta">{timeAgo(p.updatedAt)}</span>
    </a>
  );
}

export function Home({ onOpenPalette }: { onOpenPalette: () => void }) {
  const pages = [...state.pages.values()];
  const pinned = pages.filter((p) => p.pinned);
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
      {!pages.length && (
        <div class="empty-hero">
          <h1>ようこそ</h1>
          <p>
            <kbd>{modKey}K</kbd> でページを開く・作る。エディタの外なら <kbd>c</kbd> 一打で新規作成。
          </p>
          <button class="primary" onClick={() => newPage()}>
            最初のページを作る
          </button>
        </div>
      )}
      {pinned.length > 0 && (
        <section>
          <h2>ピン留め</h2>
          {pinned.map((p) => (
            <Row p={p} />
          ))}
        </section>
      )}
      {recent.length > 0 && (
        <section>
          <h2>最近開いた</h2>
          {recent.map((p) => (
            <Row p={p} />
          ))}
        </section>
      )}
      {updated.length > 0 && (
        <section>
          <h2>最近更新されたページ</h2>
          {updated.map((p) => (
            <Row p={p} />
          ))}
          {pages.length > seen.size + updated.length && (
            <button class="ghost small" onClick={onOpenPalette}>
              ほかのページは左のワークスペースか {modKey}K で
            </button>
          )}
        </section>
      )}
      <footer class="home-foot">
        <a href="/trash" onClick={(e) => go(e, "/trash")}>
          ゴミ箱
        </a>
        <button class="ghost small" onClick={() => exportZip(state.pages.values())}>
          すべてMarkdownでダウンロード（zip）
        </button>
        <span class="muted">{state.me}</span>
      </footer>
    </div>
  );
}
