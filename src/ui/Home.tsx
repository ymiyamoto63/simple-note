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
      {p.tags.slice(0, 3).map((t) => (
        <span class="tag">#{t}</span>
      ))}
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
  const byFolder = new Map<string, Page[]>();
  for (const p of pages) {
    const k = p.folder ?? "";
    if (!byFolder.has(k)) byFolder.set(k, []);
    byFolder.get(k)!.push(p);
  }
  const folders = [...byFolder.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "ja")));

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
      {folders.map(([folder, list]) => (
        <section>
          <h2>
            {folder || "未分類"} <span class="count">{list.length}</span>
            <button class="ghost small" onClick={() => newPage("", folder || null)} title="このフォルダに作成">
              ＋
            </button>
          </h2>
          {list
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, 30)
            .map((p) => (
              <Row p={p} />
            ))}
          {list.length > 30 && (
            <button class="ghost small" onClick={onOpenPalette}>
              ほか {list.length - 30} 件は {modKey}K で「in:{folder || "…"}」
            </button>
          )}
        </section>
      ))}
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
