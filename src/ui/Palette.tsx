import { Icon } from "./icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../shared/types";
import { fold, fuzzyScore } from "../lib/normalize";
import { navigate } from "../lib/router";
import { parseQuery, searchBodies } from "../lib/search";
import type { SearchHit } from "../lib/search.worker";
import { state } from "../lib/store";
import { newPage } from "./App";
import { modKey, timeAgo } from "./util";

type Item =
  | { kind: "create"; title: string; folder: string | null }
  | { kind: "page"; page: Page; hint?: string; section?: string }
  | { kind: "hit"; page: Page; hit: SearchHit };

/**
 * Cmd+K。タイトルはメインスレッドで同期的に（1打鍵で即表示）、本文は Worker で並行して引く。
 * 何も打たない時はピン留め→最近開いた順。これが実質のホーム画面。
 */
export function Palette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => input.current?.focus(), []);

  const parsed = useMemo(() => parseQuery(q), [q]);

  useEffect(() => {
    let alive = true;
    if (!parsed.terms.length && !parsed.folder) {
      setHits([]);
      return;
    }
    void searchBodies(parsed, 30).then((h) => alive && setHits(h));
    return () => {
      alive = false;
    };
  }, [parsed]);

  const items = useMemo<Item[]>(() => {
    const pages = [...state.pages.values()];
    const recentRank = new Map(state.recent.map((r, i) => [r.id, i]));
    if (!q.trim()) {
      const pinned = pages.filter((p) => p.pinned).sort((a, b) => a.title.localeCompare(b.title, "ja"));
      const recent = state.recent
        .map((r) => state.pages.get(r.id))
        .filter((p): p is Page => !!p && !p.pinned)
        .slice(0, 12);
      const seen = new Set([...pinned, ...recent].map((p) => p.id));
      const updated = pages
        .filter((p) => !seen.has(p.id))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 8);
      // 自分が書いたページの未読の更新を一番上に
      const noticed = state.notices
        .filter((n) => !n.read && state.pages.has(n.pageId))
        .slice(0, 5)
        .map((n) => state.pages.get(n.pageId)!);
      const noticedIds = new Set(noticed.map((p) => p.id));
      return [
        ...noticed.map((page) => ({ kind: "page" as const, page, hint: `${page.updatedBy.split("@")[0]}さんが更新`, section: "お知らせ" })),
        ...pinned.filter((p) => !noticedIds.has(p.id)).map((page) => ({ kind: "page" as const, page, hint: "", section: "ピン留め" })),
        ...recent.filter((p) => !noticedIds.has(p.id)).map((page) => ({ kind: "page" as const, page, hint: "", section: "最近開いた" })),
        ...updated.filter((p) => !noticedIds.has(p.id)).map((page) => ({ kind: "page" as const, page, hint: timeAgo(page.updatedAt), section: "最近更新されたページ" })),
      ];
    }
    const fq = fold(parsed.text);
    const ffolder = parsed.folder ? fold(parsed.folder) : null;
    const scored: { page: Page; s: number }[] = [];
    for (const p of pages) {
      if (ffolder) {
        const f = fold(p.folder ?? "");
        if (f !== ffolder && !f.startsWith(ffolder + "/")) continue;
      }
      let s = fq ? fuzzyScore(fq, fold(p.title || "無題")) : 1;
      if (s <= 0) continue;
      const r = recentRank.get(p.id);
      if (r !== undefined) s += 40 - Math.min(r, 40); // 最近開いたものを加点
      if (p.pinned) s += 20;
      scored.push({ page: p, s });
    }
    scored.sort((a, b) => b.s - a.s);
    const titleItems: Item[] = scored.slice(0, 10).map(({ page }) => ({ kind: "page", page }));
    const titleIds = new Set(titleItems.map((i) => (i as { page: Page }).page.id));
    const hitItems: Item[] = hits
      .filter((h) => !titleIds.has(h.id) && state.pages.has(h.id))
      .slice(0, 20)
      .map((hit) => ({ kind: "hit", page: state.pages.get(hit.id)!, hit }));
    const exact = pages.some((p) => fold(p.title) === fq);
    const create: Item[] = parsed.text && !exact ? [{ kind: "create", title: parsed.text, folder: parsed.folder }] : [];
    return [...create, ...titleItems, ...hitItems];
  }, [q, parsed, hits]);

  // 既定の選択: 一致するページがあればそれ、なければ「新規作成」
  useEffect(() => {
    const firstPage = items.findIndex((i) => i.kind !== "create");
    const topIsCreate = items[0]?.kind === "create";
    setSel(topIsCreate && firstPage > 0 && items[firstPage].kind === "page" ? firstPage : 0);
  }, [items]);

  useEffect(() => {
    list.current?.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const open = (item: Item | undefined, forceCreate = false) => {
    if (forceCreate && parsed.text) {
      newPage(parsed.text, parsed.folder);
    } else if (!item) return;
    else if (item.kind === "create") newPage(item.title, item.folder);
    else navigate(`/p/${item.page.id}`);
    onClose();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      e.preventDefault();
      setSel((s) => Math.min(items.length - 1, s + 1));
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      open(items[sel], e.metaKey || e.ctrlKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  let lastSection = "";
  return (
    <div class="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="palette" role="dialog" aria-label="ページを開く">
        <input
          ref={input}
          class="palette-input"
          value={q}
          placeholder="ページ名・本文を検索、なければ Enter で作成（in:ワークスペース で絞り込み）"
          onInput={(e) => setQ((e.target as HTMLInputElement).value)}
          onKeyDown={onKey}
        />
        <div class="palette-list" ref={list}>
          {items.map((item, i) => {
            const section = item.kind === "hit" ? "本文に含む" : item.kind === "page" ? (q.trim() ? "ページ" : (item.section ?? "")) : "";
            const header = section && section !== lastSection ? <div class="palette-section">{section}</div> : null;
            lastSection = section || lastSection;
            return (
              <>
                {header}
                <div
                  class={`palette-item kind-${item.kind}` + (i === sel ? " is-selected" : "")}
                  onMouseMove={() => i !== sel && setSel(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    open(item);
                  }}
                >
                  {item.kind === "create" ? (
                    <>
                      <span class="pi-icon"><Icon name="plus" size={16} /></span>
                      <span class="pi-title">
                        新規作成：<b>{item.title}</b>
                        {item.folder && <span class="pi-folder">{item.folder}</span>}
                      </span>
                      <kbd>{i === sel ? "Enter" : `${modKey}Enter`}</kbd>
                    </>
                  ) : (
                    <>
                      <span class="pi-icon">{item.page.pinned ? <Icon name="star" size={16} filled /> : <Icon name="page" size={16} />}</span>
                      <span class="pi-main">
                        <span class="pi-title">
                          {item.page.title || "無題"}
                          {item.page.folder && <span class="pi-folder">{item.page.folder}</span>}
                        </span>
                        {item.kind === "hit" && item.hit.snippet && (
                          <span class="pi-snippet">
                            {item.hit.snippet.slice(0, item.hit.matchStart)}
                            <mark>{item.hit.snippet.slice(item.hit.matchStart, item.hit.matchEnd)}</mark>
                            {item.hit.snippet.slice(item.hit.matchEnd)}
                          </span>
                        )}
                      </span>
                      {item.kind === "page" && item.hint && <span class="pi-hint">{item.hint}</span>}
                    </>
                  )}
                </div>
              </>
            );
          })}
          {!items.length && <div class="palette-empty">まだページがありません。名前を打って Enter で作成できます</div>}
        </div>
        <div class="palette-foot">
          <span>
            <kbd>↑↓</kbd> 選択
          </span>
          <span>
            <kbd>Enter</kbd> 開く
          </span>
          <span>
            <kbd>{modKey}Enter</kbd> この名前で新規作成
          </span>
          <span>
            <kbd>Esc</kbd> 閉じる
          </span>
        </div>
      </div>
    </div>
  );
}
