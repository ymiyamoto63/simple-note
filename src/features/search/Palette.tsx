import { byText } from "../../../shared/collate";
import { Icon } from "../../kit/icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { isImeKey } from "../../kit/ime";
import { blankMarkup, type Jump } from "../../note/find";
import { finder } from "../../note/loose";
import { fold, fuzzyScore, searchFold } from "../../../shared/normalize";
import { navigate } from "../../kit/router";
import { openAt } from "../../store/jump";
import { allCommands, type Command } from "../../kit/commands";
import { findCommands } from "./domain/commands";
import { hasFilter, matcher } from "./domain/query";
import { parseQuery, searchBodies } from "../../store/search";
import type { Place, SearchHit } from "../../store/search.worker";
import { pins, state } from "../../store";
import { currentFolder, newPage } from "../page/newPage";
import { noticeJump, noticeText } from "../notices/notice";
import { combo, nameOf, timeAgo } from "../../kit/util";

type Item =
  | { kind: "create"; title: string; folder: string | null }
  | { kind: "command"; command: Command }
  | { kind: "page"; page: Page; hint?: string; section?: string; jump?: Jump; places?: Place[] }
  | { kind: "hit"; page: Page; hit: SearchHit; places: Place[] }
  /** 開いた行の下に並べる、ページの中の1か所 */
  | { kind: "place"; page: Page; place: Place };

/** 本文の何か所で見つかったか。1か所なら、開くまでもないので並べない */
const placesIn = (item: Item | undefined) => (item && (item.kind === "hit" || item.kind === "page") && item.places && item.places.length > 1 ? item.places : null);

const Snippet = ({ of: s }: { of: { snippet: string; matchStart: number; matchEnd: number } }) => (
  <span class="pi-snippet">
    {s.snippet.slice(0, s.matchStart)}
    <mark>{s.snippet.slice(s.matchStart, s.matchEnd)}</mark>
    {s.snippet.slice(s.matchEnd)}
  </span>
);

/** 前に探した言葉と、開いた物。結果を順に見る時に、打ち直さずに済むよう残す（端末には書かない） */
let last: { q: string; opened: string; at: number } | null = null;
const KEEP_MS = 10 * 60_000;
const recall = () => (last && Date.now() - last.at < KEEP_MS ? last : null);
/** 一覧の中で同じ物か */
const idOf = (item: Item) => (item.kind === "place" ? `${item.page.id}:${item.place.nth}` : "page" in item ? item.page.id : "");

/**
 * Cmd+K。タイトルはメインスレッドで同期的に（1打鍵で即表示）、本文は Worker で並行して引く。
 * 何も打たない時はピン留め→最近開いた順。これが実質のホーム画面。
 */
export function Palette({ onClose }: { onClose: () => void }) {
  const [before] = useState(recall);
  const [q, setQ] = useState(before?.q ?? "");
  /** 本文の一致。of はどの検索の結果か（打っている間は、1つ前の結果を出したまま次を待つ） */
  const [{ hits, of }, setHits] = useState<{ hits: SearchHit[]; of: unknown }>({ hits: [], of: null });
  /** 矢印やマウスで自分で選んだもの。of はどの一覧で選んだか（一覧が変わったら既定の選択に戻す） */
  const [pick, setPick] = useState<{ i: number; of: unknown }>({ i: 0, of: null });
  /** 中の見つかった所を並べているページ */
  const [opened, setOpened] = useState<{ ids: ReadonlySet<string>; of: unknown }>({ ids: new Set(), of: null });
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select(); // そのまま打てば、新しい検索になる
  }, []);
  // 選ばずに閉じても、打った言葉は残す
  const typed = useRef(q);
  typed.current = q;
  const keep = useRef<string | null>(before?.opened ?? "");
  useEffect(
    () => () => {
      last = typed.current.trim() && keep.current !== null ? { q: typed.current, opened: keep.current, at: Date.now() } : null;
    },
    [],
  );

  const parsed = useMemo(() => parseQuery(q), [q]);
  const latest = useRef(parsed);
  latest.current = parsed;
  const waiting = useRef(false);

  useEffect(() => {
    let alive = true;
    if (!parsed.terms.length) {
      setHits({ hits: [], of: parsed });
      return;
    }
    void searchBodies(parsed, 30).then((h) => alive && setHits({ hits: h, of: parsed }));
    return () => {
      alive = false;
    };
  }, [parsed]);

  const found = useMemo<Item[]>(() => {
    const pages = [...state.pages.values()];
    const recentRank = new Map(state.recent.map((r, i) => [r.id, i]));
    if (!q.trim()) {
      const pinned = pages.filter((p) => pins.has(p.id)).sort((a, b) => byText(a.title, b.title));
      const recent = state.recent
        .map((r) => state.pages.get(r.id))
        .filter((p): p is Page => !!p && !pins.has(p.id))
        .slice(0, 12);
      const seen = new Set([...pinned, ...recent].map((p) => p.id));
      const updated = pages
        .filter((p) => !seen.has(p.id))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 8);
      // 自分が書いたページの未読の更新を一番上に
      const noticed = state.notices
        .flatMap((n) => {
          const page = n.read ? undefined : state.pages.get(n.pageId);
          return page ? [{ n, page }] : [];
        })
        .slice(0, 5);
      const noticedIds = new Set(noticed.map((x) => x.page.id));
      return [
        ...noticed.map(({ n, page }) => ({ kind: "page" as const, page, hint: noticeText(n), section: "お知らせ", jump: noticeJump(n) })),
        ...pinned.filter((p) => !noticedIds.has(p.id)).map((page) => ({ kind: "page" as const, page, hint: "", section: "ピン留め" })),
        ...recent.filter((p) => !noticedIds.has(p.id)).map((page) => ({ kind: "page" as const, page, hint: "", section: "最近開いた" })),
        ...updated.filter((p) => !noticedIds.has(p.id)).map((page) => ({ kind: "page" as const, page, hint: timeAgo(page.updatedAt), section: "最近更新されたページ" })),
      ];
    }
    const fq = searchFold(parsed.text);
    const loose = finder(parsed.text);
    const wanted = matcher(parsed);
    const scored: { page: Page; s: number }[] = [];
    const phrases = parsed.phrases.flatMap((t) => finder(t) ?? []);
    const without = parsed.exclude.flatMap((t) => finder(t) ?? []);
    /** 除く言葉を、題名か本文に含まない物だけを n 件。本文を読むのは出す分だけにする */
    const keep = (list: typeof scored, n: number) => {
      if (!without.length) return list.slice(0, n);
      const out: typeof scored = [];
      for (const x of list) {
        const text = searchFold(`${x.page.title}\n${blankMarkup(x.page.body)}`);
        if (!without.some((find) => find(text, 0))) out.push(x);
        if (out.length === n) break;
      }
      return out;
    };
    for (const p of pages) {
      if (!wanted(p)) continue;
      const title = searchFold(p.title || "無題");
      if (phrases.some((find) => !find(title, 0))) continue;
      let s = fq ? fuzzyScore(fq, title) : 1;
      // 「ユーザー」で「ユーザ一覧」のような表記の揺れ。そのままの一致よりは下に出す
      const near = s < 500 && loose?.(title, 0);
      if (near) s = Math.max(500, 900 - near.at);
      if (s <= 0) continue;
      const r = recentRank.get(p.id);
      if (r !== undefined) s += 40 - Math.min(r, 40); // 最近開いたものを加点
      if (pins.has(p.id)) s += 20;
      scored.push({ page: p, s });
    }
    // 絞り込みだけの時は、合うページを新しい順に並べる
    if (!fq) return keep(scored.sort((a, b) => b.page.updatedAt - a.page.updatedAt), 50).map(({ page }) => ({ kind: "page", page, hint: `${nameOf(page.updatedBy)}・${timeAgo(page.updatedAt)}` }));
    scored.sort((a, b) => b.s - a.s);
    const hint = (p: Page) => (hasFilter({ ...parsed, folder: null }) ? `${nameOf(p.updatedBy)}・${timeAgo(p.updatedAt)}` : "");
    const inBody = new Map(hits.map((h) => [h.id, h.places]));
    const titleItems: Item[] = keep(scored, 10).map(({ page }) => ({ kind: "page", page, hint: hint(page), places: inBody.get(page.id) }));
    const titleIds = new Set(titleItems.map((i) => (i as { page: Page }).page.id));
    const hitItems: Item[] = hits
      .flatMap((hit): Item[] => {
        const page = titleIds.has(hit.id) ? undefined : state.pages.get(hit.id);
        return page ? [{ kind: "hit", page, hit, places: hit.places }] : [];
      })
      .slice(0, 20);
    const exact = pages.some((p) => fold(p.title) === fold(parsed.text));
    const create: Item[] = parsed.text && !exact && !parsed.exclude.length ? [{ kind: "create", title: parsed.text, folder: parsed.folder ?? currentFolder() }] : [];
    const commands: Item[] = hasFilter(parsed) ? [] : findCommands(parsed.text, allCommands()).map((command) => ({ kind: "command", command }));
    // 題名の一致が多くても、操作が画面の外へ出ないように
    return [...create, ...titleItems.slice(0, 5), ...commands, ...titleItems.slice(5), ...hitItems];
  }, [q, parsed, hits]);

  const items = useMemo<Item[]>(
    () =>
      opened.of !== found
        ? found
        : found.flatMap((item) => {
            const places = placesIn(item);
            if (!places || !("page" in item) || !opened.ids.has(item.page.id)) return [item];
            const { page } = item;
            return [item, ...places.map((place) => ({ kind: "place" as const, page, place }))];
          }),
    [found, opened],
  );

  // 既定の選択: 題名に一致するページ、操作、本文に一致するページの順で、あればそれ。なければ「新規作成」。
  // 描いた後に選び直すと、その隙の Enter が新規作成になるので、一覧と同時に決める
  const picked = pick.of === found;
  /** 前に開いた物 */
  const again = !picked && before?.opened && q === before.q ? items.findIndex((i) => idOf(i) === before.opened) : -1;
  const sel = picked ? pick.i : again >= 0 ? again : items[0]?.kind === "create" && items.length > 1 ? 1 : 0;
  const setSel = (i: number) => setPick({ i, of: found });
  /** 見つかった所を開く・閉じる。下に出し入れするだけなので、押した行の番号は変わらない */
  const toggle = (i: number, on?: boolean) => {
    const item = items[i];
    if (!placesIn(item) || !item || !("page" in item)) return false;
    const next = new Set(opened.of === found ? opened.ids : []);
    if (on === next.has(item.page.id)) return false;
    if (!next.delete(item.page.id)) next.add(item.page.id);
    setOpened({ ids: next, of: found });
    setSel(i);
    return true;
  };

  useEffect(() => {
    list.current?.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const open = (item: Item | undefined, forceCreate = false) => {
    // 作った後や、操作を選んだ後は、探し終えている
    if (item || forceCreate) keep.current = !item || (forceCreate && parsed.text) || item.kind === "create" || item.kind === "command" ? null : idOf(item);
    if (forceCreate && parsed.text) {
      newPage(parsed.text, parsed.folder ?? currentFolder());
    } else if (!item) return;
    else if (item.kind === "create") newPage(item.title, item.folder);
    else if (item.kind === "command") {
      // 検索欄が消えてから動かす（印刷に写り込んだり、本文に置いたカーソルを奪ったりしないように）
      setTimeout(item.command.run);
    } else if (item.kind === "hit") openAt(item.page.id, { terms: parsed.terms });
    else if (item.kind === "place") openAt(item.page.id, { terms: parsed.terms, nth: item.place.nth });
    else if (item.jump) openAt(item.page.id, item.jump);
    else navigate(`/p/${item.page.id}`);
    onClose();
  };

  const onKey = (e: KeyboardEvent) => {
    if (isImeKey(e)) return; // 変換の候補選び・確定・取り消し
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      e.preventDefault();
      setSel(Math.min(items.length - 1, sel + 1));
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      e.preventDefault();
      setSel(Math.max(0, sel - 1));
    } else if (e.key === "ArrowRight" && e.currentTarget instanceof HTMLInputElement && e.currentTarget.selectionStart === q.length) {
      // 文字の終わりで → を押したら、見つかった所を開く
      if (toggle(sel, true)) e.preventDefault();
    } else if (e.key === "ArrowLeft" && picked) {
      // 中の1か所を選んでいる時は、元の行へ戻って閉じる
      let at = sel;
      while (items[at]?.kind === "place") at--;
      if (toggle(at, false)) e.preventDefault();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const force = e.metaKey || e.ctrlKey;
      const item = items[sel];
      // 本文の検索がまだ終わっていない時に、早打ちの Enter で新しいページを作ったり、1つ前の結果を開いたりしない
      if (!force && !picked && of !== parsed && item?.kind !== "page" && item?.kind !== "command") {
        if (waiting.current) return;
        waiting.current = true;
        void searchBodies(parsed, 1).then(([h]) => {
          waiting.current = false;
          if (!input.current || latest.current !== parsed) return; // 閉じたか、続きを打った
          const page = h && state.pages.get(h.id);
          open(page ? { kind: "hit", page, hit: h, places: h.places } : items.find((i) => i.kind === "create"));
        });
        return;
      }
      open(item, force);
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
          placeholder="ページ名・本文・操作を検索、なければ作成"
          onInput={(e) => setQ((e.target as HTMLInputElement).value)}
          onKeyDown={onKey}
        />
        <div class="palette-list" ref={list}>
          {items.map((item, i) => {
            const section = item.kind === "hit" ? "本文に含む" : item.kind === "command" ? "操作" : item.kind === "place" ? lastSection : item.kind === "page" ? (q.trim() ? "ページ" : (item.section ?? "")) : "";
            const header = section && section !== lastSection ? <div class="palette-section">{section}</div> : null;
            lastSection = section || lastSection;
            return (
              <>
                {header}
                <div
                  class={`palette-item kind-${item.kind}` + (i === sel ? " is-selected" : "")}
                  onMouseMove={() => {
                    if (i !== sel) setSel(i);
                  }}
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
                      <kbd>{i === sel ? "Enter" : combo("Enter")}</kbd>
                    </>
                  ) : item.kind === "command" ? (
                    <>
                      <span class="pi-icon"><Icon name="run" size={16} /></span>
                      <span class="pi-title">
                        {item.command.label}
                        {item.command.hint && <span class="pi-folder">{item.command.hint}</span>}
                      </span>
                    </>
                  ) : item.kind === "place" ? (
                    <Snippet of={item.place} />
                  ) : (
                    <>
                      <span class="pi-icon">{pins.has(item.page.id) ? <Icon name="pin" size={16} filled /> : <Icon name="page" size={16} />}</span>
                      <span class="pi-main">
                        <span class="pi-title">
                          {item.page.title || "無題"}
                          {item.page.folder && <span class="pi-folder">{item.page.folder}</span>}
                        </span>
                        {item.kind === "hit" && item.hit.snippet && <Snippet of={item.hit} />}
                      </span>
                      {placesIn(item) && (
                        <button
                          type="button"
                          class="pi-places"
                          tabIndex={-1}
                          title="見つかった所を並べる（→ でも開きます）"
                          aria-expanded={opened.of === found && opened.ids.has(item.page.id)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            toggle(i);
                          }}
                        >
                          本文に{placesIn(item)?.length}か所
                          <Icon name="chevron" size={13} />
                        </button>
                      )}
                      {item.kind === "page" && item.hint && <span class="pi-hint">{item.hint}</span>}
                    </>
                  )}
                </div>
              </>
            );
          })}
          {!items.length && <div class="palette-empty">{q.trim() ? "見つかりません" : "まだページがありません。名前を打って Enter で作成できます"}</div>}
        </div>
        <div class="palette-foot">
          <span>
            <kbd>↑↓</kbd> 選択
          </span>
          <span>
            <kbd>Enter</kbd> 開く
          </span>
          <span>
            <kbd>{combo("Enter")}</kbd> この名前で新規作成
          </span>
          <span>
            <kbd>Esc</kbd> 閉じる
          </span>
          <span class="palette-tips" title="in: は配下も含みます。更新: は 今日・昨日・今週・先週・今月・先月・7日・12/18・2026-12 など">
            絞り込み <code>in:開発</code> <code>by:佐藤</code> <code>更新:今週</code> <code>"語句"</code> <code>-除く</code>
          </span>
        </div>
      </div>
    </div>
  );
}
