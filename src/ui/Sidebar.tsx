import { Icon } from "./icons";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../shared/types";
import { normalizeWorkspace } from "../../shared/frontmatter";
import { isImeKey } from "../lib/ime";
import { navigate } from "../lib/router";
import { copyPages, deletePage, deleteWorkspace, getWorkspaceTick, movePages, recordUndo, renameWorkspace, restorePage, state, undo } from "../lib/store";
import { importNotes, pickNotes } from "./importNotes";
import { allWorkspaces, ancestors, buildTree, droppedInto, movedFolder, type WsNode } from "../lib/workspace";
import { flashWorkspace, shrinkPageRow } from "../lib/feel";
import { land, lift } from "../lib/lift";
import { useStore } from "../lib/useStore";
import { newPage } from "./App";
import { errorText } from "../lib/errorText";
import { toast } from "./toast";
import { useDismiss } from "./useDismiss";
import { useDone } from "./useDone";
import { isMac, isTypingTarget } from "./util";

/** 未分類（ワークスペースなし）の開閉に使うキー。ワークスペース名には使えない文字 */
const LOOSE = "\u0000";
/** 1つのワークスペースで最初に並べるページ数。多いワークスペースでも描画を軽く保つ */
const SHOW = 50;
const DRAG_TYPE = "application/x-note-page";
const DRAG_WS = "application/x-note-workspace";
/** 左メニューの見出し（一番上の段）を落とし先にする時のキー */
const TOP = "\u0001";
const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : null);
const join = (parent: string | null, name: string) => (parent ? `${parent}/${name}` : name);
const isDeleteKey = (e: KeyboardEvent) =>
  !e.isComposing && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "Delete" || (isMac && e.key === "Backspace"));

// 開いているワークスペースは見え方の話なので、この端末にだけ覚える
const loadOpen = () => {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem("ws-open") ?? "[]"));
  } catch {
    return new Set<string>();
  }
};
const saveOpen = (s: Set<string>) => localStorage.setItem("ws-open", JSON.stringify([...s]));

/**
 * 左メニューのワークスペース。ディレクトリのように入れ子で並べ、ページをドラッグで移せる。
 * 実体は各ページの folder だけ（lib/workspace.ts）。
 */
export function Sidebar({ currentId, onNavigate, onResize }: { currentId: string | null; onNavigate: () => void; onResize: (width: number) => void }) {
  useStore(getWorkspaceTick);
  const tick = getWorkspaceTick();
  const tree = useMemo(() => buildTree(state.pages.values()), [tick]);
  const [open, setOpen] = useState(loadOpen);
  const [more, setMore] = useState(new Set<string>());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** 子ワークスペースの名前を入れている親 */
  const [addingIn, setAddingIn] = useState<string | null>(null);
  /** 「⋯」のメニューを開いているワークスペースと、出す位置 */
  const [menu, setMenu] = useState<WsMenuAt | null>(null);
  /** 選んだページの移動先を選ぶメニュー */
  const [moving, setMoving] = useState<WsMenuAt | null>(null);
  const [dropAt, setDropAt] = useState<string | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [copied, markCopied] = useDone();
  const [clipboard, setClipboard] = useState(new Set<string>());
  const [pasteDestination, setPasteDestination] = useState<string | null>(null);

  const current = currentId ? state.pages.get(currentId) : undefined;
  // 開いたページのワークスペースは自動で開く
  useEffect(() => {
    const need = current ? (current.folder ? ancestors(current.folder) : [LOOSE]) : [];
    if (need.every((p) => open.has(p))) return;
    const next = new Set([...open, ...need]);
    setOpen(next);
    saveOpen(next);
  }, [currentId, current?.folder]);

  const toggle = (path: string) => {
    const next = new Set(open);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setOpen(next);
    saveOpen(next);
  };

  const go = (e: MouseEvent, id: string) => {
    e.preventDefault();
    navigate(`/p/${id}`);
    onNavigate();
  };

  const create = (folder: string | null) => {
    newPage("", folder);
    onNavigate();
  };

  /** ワークスペースを名前ごと移す（改名・入れ子への移動の両方） */
  const move = (from: string, to: string | null) => {
    if (!to || to === from) return;
    if (to.startsWith(from + "/")) {
      toast("自分の中には移せません");
      return;
    }
    const n = renameWorkspace(from, to);
    const next = new Set<string>();
    for (const p of open) next.add(movedFolder(p, from, to) ?? p);
    for (const a of ancestors(to)) next.add(a);
    setOpen(next);
    saveOpen(next);
    if (n) toast(`「${from}」を「${to}」にしました（${n}ページ）`);
  };

  /** 名前だけを変える（置き場所はそのまま）。名前に / を入れると、その場で入れ子になる */
  const rename = (from: string, raw: string) => {
    setRenaming(null);
    const name = normalizeWorkspace(raw);
    if (name) move(from, join(parentOf(from), name));
  };

  const removeWorkspace = (ws: string) => {
    if (!window.confirm(`「${ws}」を削除しますか？\n中のページと子ワークスペースは残り、一段上へ移ります。`)) return;
    const n = deleteWorkspace(ws);
    const next = new Set<string>();
    for (const p of open) {
      if (p === ws || p.startsWith(ws + "/")) continue;
      next.add(p);
    }
    setOpen(next);
    saveOpen(next);
    toast(n ? `「${ws}」を削除し、${n}ページを移しました` : `「${ws}」を削除しました`);
  };

  const removePage = (id: string) => {
    const page = state.pages.get(id);
    if (!page) return;
    const title = page.title || "無題";
    const itemId = page.itemId;
    const message = itemId ? "ゴミ箱へ移動します。" : "まだ保存されていないため、元に戻せません。";
    if (!window.confirm(`「${title}」を削除しますか？\n${message}`)) return;
    shrinkPageRow(page.id);
    const done = deletePage(page.id);
    if (itemId) {
      let restoredId: string | null = null;
      recordUndo({
        undo: async () => {
          await done;
          restoredId = await restorePage(itemId);
        },
        redo: async () => {
          if (restoredId) await deletePage(restoredId);
        },
      });
    }
    if (page.id === currentId) {
      navigate("/", true);
      onNavigate();
    }
    toast(
      itemId ? `「${title}」をゴミ箱に移しました` : `「${title}」を削除しました`,
      itemId
        ? {
            label: "元に戻す",
            run: () =>
              void done.then(async () => {
                const back = await restorePage(itemId);
                if (back) navigate(`/p/${back}`);
              }).catch((e) => toast(`元に戻せませんでした。${errorText(e)}`)),
          }
        : undefined,
    );
  };

  const togglePageSelection = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** 選んだページを動かす時は全部、選んでいないページを動かす時はそのページだけ */
  const together = (id: string) => (selected.has(id) ? [...selected].filter((x) => state.pages.has(x)) : [id]);

  const moveTo = (ids: string[], folder: string | null) => {
    const title = state.pages.get(ids[0])?.title || "無題";
    const n = movePages(ids, folder);
    if (!n) return;
    const next = new Set([...open, ...(folder ? ancestors(folder) : [LOOSE])]);
    setOpen(next);
    saveOpen(next);
    setSelected(new Set());
    flashWorkspace(folder);
    toast(`${n === 1 ? `「${title}」` : `${n}ページ`}を${folder ? `「${folder}」` : "未分類"}に移しました`, { label: "元に戻す", run: () => void undo() });
  };

  /** 選んだページをまとめてゴミ箱へ */
  const removeSelected = () => {
    const pages = [...selected].flatMap((id) => state.pages.get(id) ?? []);
    if (pages.length < 2) return pages[0] && removePage(pages[0].id);
    const saved = pages.flatMap((p) => p.itemId ?? []);
    const lost = pages.length - saved.length;
    if (!window.confirm(`選んだ${pages.length}ページを削除しますか？\nゴミ箱へ移動します。${lost ? `まだ保存されていない${lost}ページは元に戻せません。` : ""}`)) return;
    setSelected(new Set());
    const removing = Promise.all(pages.map((p) => deletePage(p.id)));
    if (currentId && selected.has(currentId)) {
      navigate("/", true);
      onNavigate();
    }
    let back: string[] = [];
    const restore = async () => {
      await removing;
      back = [];
      for (const itemId of saved) {
        const id = await restorePage(itemId);
        if (id) back.push(id);
      }
    };
    if (saved.length) recordUndo({ undo: restore, redo: async () => void (await Promise.all(back.map((id) => deletePage(id)))) });
    toast(`${pages.length}ページをゴミ箱に移しました`, saved.length ? { label: "元に戻す", run: () => void undo() } : undefined);
  };

  const copySelected = () => {
    if (!selected.size) return;
    setClipboard(new Set(selected));
    markCopied("selected");
    toast(`${selected.size}ページをコピーしました`);
  };

  const pasteCopied = () => {
    if (!clipboard.size) return;
    const copies = copyPages([...clipboard], pasteDestination);
    const destination = pasteDestination ? `「${pasteDestination}」` : "未分類";
    if (copies.length) {
      const next = new Set(open);
      if (pasteDestination) for (const a of ancestors(pasteDestination)) next.add(a);
      else next.add(LOOSE);
      setOpen(next);
      saveOpen(next);
      flashWorkspace(pasteDestination);
      toast(`${copies.length}ページを${destination}へペーストしました`);
    }
  };

  /** 子ワークスペースを作る。ページが無いと残らないので最初のページも作る */
  const addChild = (parent: string, raw: string) => {
    setAddingIn(null);
    const name = normalizeWorkspace(raw);
    if (name) create(join(parent, name));
  };

  const addWorkspace = (raw: string) => {
    setAdding(false);
    const ws = normalizeWorkspace(raw);
    if (!ws) return;
    // ワークスペースはページの置き場所なので、作る時に最初のページも作る
    create(ws);
  };

  const dropTo = (e: DragEvent, folder: string | null) => {
    e.preventDefault();
    e.stopPropagation(); // 入れ子の外側のワークスペースにまで落とさない
    setDropAt(null);
    const ws = e.dataTransfer?.getData(DRAG_WS);
    if (ws) {
      // ワークスペースを別のワークスペースの中（または一番上の段）へ
      const to = droppedInto(ws, folder);
      if (to === null) toast("自分の中には移せません");
      else {
        if (to !== ws) land();
        move(ws, to);
        if (to !== ws) flashWorkspace(to);
      }
      return;
    }
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) {
      dispatchEvent(new Event("files-dropped"));
      const notes = files.filter((f) => /\.(?:md|markdown|zip)$/i.test(f.name));
      if (notes.length) void importNotes(notes, folder);
      else toast("左メニューに落とせるのは、Markdown（.md）と zip だけです。ほかのファイルはページに落としてください");
      return;
    }
    const ids = (e.dataTransfer?.getData(DRAG_TYPE) ?? "").split("\n").filter((id) => state.pages.has(id));
    if (!ids.some((id) => state.pages.get(id)!.folder !== folder)) return;
    land();
    moveTo(ids, folder);
  };
  const dropProps = (key: string, folder: string | null, accept: string[] = [DRAG_TYPE, DRAG_WS, "Files"]) => ({
    onDragOver: (e: DragEvent) => {
      if (!accept.some((t) => e.dataTransfer?.types.includes(t))) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer!.dropEffect = e.dataTransfer!.types.includes("Files") ? "copy" : "move";
      if (dropAt !== key) setDropAt(key);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropAt((d) => (d === key ? null : d));
    },
    onDrop: (e: DragEvent) => dropTo(e, folder),
  });

  const handleSidebarKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing || e.repeat || isTypingTarget(e.target)) return;
    const key = e.key.toLowerCase();
    if (key === "c" && selected.size) {
      e.preventDefault();
      copySelected();
    } else if (key === "v" && clipboard.size) {
      e.preventDefault();
      pasteCopied();
    }
  };

  const navRef = useRef<HTMLElement | null>(null);
  const startResize = (e: PointerEvent) => {
    if (matchMedia("(max-width: 899px)").matches) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = navRef.current?.getBoundingClientRect().width ?? 260;
    document.body.classList.add("side-resizing");
    const move = (ev: PointerEvent) => onResize(startWidth + ev.clientX - startX);
    const stop = () => {
      document.body.classList.remove("side-resizing");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const pageLinks = (key: string, pages: Page[]) => {
    const shown = more.has(key) ? pages : pages.slice(0, SHOW);
    return (
      <>
        {shown.map((p) => (
          <div class={"ws-page-row" + (p.id === currentId ? " is-current" : "") + (selected.has(p.id) ? " is-selected" : "")} key={p.id} data-page={p.id}>
            <button
              class="ws-page-select"
              type="button"
              aria-pressed={selected.has(p.id)}
              aria-label={`「${p.title || "無題"}」を選択`}
              title={selected.has(p.id) ? "選択を解除" : "選択（まとめて移動・コピー・削除）"}
              onClick={() => togglePageSelection(p.id)}
            ></button>
            <a
              class="ws-page"
              href={`/p/${p.id}`}
              draggable
              onDragStart={(e) => {
                e.stopPropagation();
                const ids = together(p.id);
                e.dataTransfer!.setData(DRAG_TYPE, ids.join("\n"));
                lift(e, e.currentTarget.closest(".ws-page-row"), ids.length > 1 ? `${ids.length}ページ` : p.title || "無題");
                e.dataTransfer!.effectAllowed = "move";
              }}
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  togglePageSelection(p.id);
                  e.currentTarget.focus();
                  return;
                }
                go(e, p.id);
              }}
              onKeyDown={(e) => {
                if (!isDeleteKey(e)) return;
                e.preventDefault();
                if (selected.has(p.id)) removeSelected();
                else removePage(p.id);
              }}
              title={`${isMac ? "⌘" : "Ctrl"}+クリックで選択、Delete キーで削除`}
            >
              {p.title || "無題"}
            </a>
            <button class="ws-act" title="ページを削除" aria-label={`「${p.title || "無題"}」を削除`} onClick={() => removePage(p.id)}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        ))}
        {pages.length > shown.length && (
          <button class="ws-more" onClick={() => setMore(new Set([...more, key]))}>
            ほか {pages.length - shown.length} 件
          </button>
        )}
      </>
    );
  };

  const node = (n: WsNode) => {
    const isOpen = open.has(n.path);
    return (
      <div class={"ws-node" + (dropAt === n.path ? " is-drop" : "") + (pasteDestination === n.path ? " is-paste-target" : "")} key={n.path} {...dropProps(n.path, n.path)}>
        {renaming === n.path ? (
          <NameInput initial={n.name} onDone={(v) => (v === null ? setRenaming(null) : rename(n.path, v))} />
        ) : (
          <div
            class={"ws-row" + (menu?.path === n.path ? " is-menu" : "")}
            data-ws={n.path}
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              e.dataTransfer!.setData(DRAG_WS, n.path);
              lift(e, e.currentTarget, n.name);
              e.dataTransfer!.effectAllowed = "move";
            }}
          >
            <button
              class="ws-select"
              aria-label={`ワークスペース「${n.path}」`}
              aria-expanded={isOpen}
              title="ダブルクリックで名前を変更、Delete キーで削除。ドラッグで移動"
              onClick={() => {
                setPasteDestination(n.path);
                toggle(n.path);
              }}
              onDblClick={() => setRenaming(n.path)}
              onKeyDown={(e) => {
                if (!isDeleteKey(e)) return;
                e.preventDefault();
                removeWorkspace(n.path);
              }}
            >
              <span class={"ws-caret" + (isOpen ? " is-open" : "")}><Icon name="chevron" size={12} /></span>
              <span class="ws-name">{n.name}</span>
              <span class="ws-count">{n.total}</span>
            </button>
            <button
              class="ws-act"
              title="このワークスペースにページを作る"
              onClick={(e) => {
                e.stopPropagation();
                create(n.path);
              }}
            >
              <Icon name="plus" size={15} />
            </button>
            <button
              class="ws-act ws-more-act"
              title="名前の変更・削除など"
              aria-label={`ワークスペース「${n.path}」のメニュー`}
              aria-haspopup="menu"
              aria-expanded={menu?.path === n.path}
              onClick={(e) => {
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                setMenu(menu?.path === n.path ? null : { path: n.path, x: r.left, y: r.bottom + 4, from: e.currentTarget });
              }}
            >
              <Icon name="more" size={15} />
            </button>
          </div>
        )}
        {(isOpen || addingIn === n.path) && (
          <div class="ws-children">
            {addingIn === n.path && <NameInput initial="" placeholder="中に作るワークスペースの名前" onDone={(v) => (v === null ? setAddingIn(null) : addChild(n.path, v))} />}
            {n.children.map(node)}
            {pageLinks(n.path, n.pages)}
          </div>
        )}
      </div>
    );
  };

  return (
    <nav ref={navRef} class="sidebar" aria-label="ワークスペース" onKeyDown={handleSidebarKeyDown}>
      <a
        class="side-tasks"
        href="/tasks"
        onClick={(e) => {
          e.preventDefault();
          navigate("/tasks");
          onNavigate();
        }}
      >
        <Icon name="check" size={16} />
        やること
      </a>
      <a
        class="side-tasks"
        href="/decisions"
        onClick={(e) => {
          e.preventDefault();
          navigate("/decisions");
          onNavigate();
        }}
      >
        <Icon name="list" size={16} />
        決定事項
      </a>
      <div class={"side-head" + (dropAt === TOP ? " is-drop" : "")} title="ワークスペースをここへドラッグすると一番上の段に戻ります" {...dropProps(TOP, null, [DRAG_WS])}>
        <span>ワークスペース</span>
        <div class="side-head-actions">
          {clipboard.size > 0 && (
            <button class="ws-text-act" title={`選択したペースト先へ貼り付け（${isMac ? "⌘" : "Ctrl"}+V）`} aria-label="ペースト先へ貼り付け" onClick={pasteCopied}>ペースト</button>
          )}
          <button class="ws-act is-visible" title="新しいワークスペース" onClick={() => setAdding(true)}>
            <Icon name="plus" size={15} />
          </button>
        </div>
      </div>
      {selected.size > 0 && (
        <div class="ws-select-bar" role="group" aria-label="選んだページの操作">
          <span class="ws-selected-count">{selected.size}件</span>
          <button
            class="ws-text-act ws-more-act"
            aria-haspopup="menu"
            aria-label="選択したページを移動"
            aria-expanded={!!moving}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMoving(moving ? null : { path: "", x: r.left, y: r.bottom + 4, from: e.currentTarget });
            }}
          >
            移動
          </button>
          <button class="ws-text-act" title={`選択したページをコピー（${isMac ? "⌘" : "Ctrl"}+C）`} aria-label="選択したページをコピー" onClick={copySelected}>{copied === "selected" ? <Icon name="done" size={14} /> : "コピー"}</button>
          <button class="ws-text-act danger" aria-label="選択したページを削除" onClick={removeSelected}>削除</button>
          <button class="ws-text-act" aria-label="選択をやめる" onClick={() => setSelected(new Set())}>解除</button>
        </div>
      )}
      {clipboard.size > 0 && (
        <div class="ws-paste-bar">
          ペースト先: {pasteDestination ? pasteDestination : "未分類"}
          <button
            type="button"
            title="選択を解除"
            aria-label="コピーと選択を解除"
            onClick={() => {
              setClipboard(new Set());
              setSelected(new Set());
            }}
          >
            解除
          </button>
        </div>
      )}
      {adding && <NameInput initial="" placeholder="新しいワークスペースの名前" onDone={(v) => (v === null ? setAdding(false) : addWorkspace(v))} />}
      {tree.roots.map(node)}
      {tree.loose.length > 0 && (
        <div class={"ws-node" + (dropAt === LOOSE ? " is-drop" : "")} {...dropProps(LOOSE, null, [DRAG_TYPE, "Files"])}>
          <div data-ws="" class={"ws-row is-loose" + (pasteDestination === null && clipboard.size > 0 ? " is-paste-target" : "")} onClick={() => {
            setPasteDestination(null);
            toggle(LOOSE);
          }}>
            <span class={"ws-caret" + (open.has(LOOSE) ? " is-open" : "")}><Icon name="chevron" size={12} /></span>
            <span class="ws-name">未分類</span>
            <span class="ws-count">{tree.loose.length}</span>
          </div>
          {open.has(LOOSE) && <div class="ws-children">{pageLinks(LOOSE, tree.loose)}</div>}
        </div>
      )}
      {moving && (
        <WsMenu
          at={moving}
          onClose={() => setMoving(null)}
          items={[...allWorkspaces(state.pages.values()).map((ws) => ({ label: ws, run: () => moveTo([...selected], ws) })), { label: "未分類（ワークスペースから外す）", run: () => moveTo([...selected], null) }]}
        />
      )}
      {menu && (
        <WsMenu
          at={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: "名前を変える", run: () => setRenaming(menu.path) },
            {
              label: "この中にワークスペースを作る",
              run: () => {
                setAddingIn(menu.path);
                if (!open.has(menu.path)) toggle(menu.path);
              },
            },
            { label: "この中に Markdown を取り込む", run: () => pickNotes(menu.path) },
            { label: "ワークスペースを削除", danger: true, run: () => removeWorkspace(menu.path) },
          ]}
        />
      )}
      {!tree.roots.length && !adding && <p class="side-empty">ページの置き場所を作れます。上の ＋ から。中に入れ子のワークスペースも作れます。</p>}
      <div class="side-foot">
        {[
          ["/help", "使い方"],
          ["/settings", "設定"],
          ["/trash", "ゴミ箱"],
        ].map(([href, label]) => (
          <a
            key={href}
            href={href}
            onClick={(e) => {
              e.preventDefault();
              navigate(href);
              onNavigate();
            }}
          >
            {label}
          </a>
        ))}
      </div>
      <button
        type="button"
        class="side-resizer"
        role="separator"
        aria-label="サイドメニューの幅"
        aria-orientation="vertical"
        aria-valuemin={180}
        aria-valuemax={480}
        aria-valuenow={Math.round(navRef.current?.getBoundingClientRect().width ?? 260)}
        title="ドラッグまたは左右矢印キーで幅を変更"
        onPointerDown={startResize}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const width = navRef.current?.getBoundingClientRect().width ?? 260;
          onResize(width + (e.key === "ArrowRight" ? 10 : -10));
        }}
      />
    </nav>
  );
}

type WsMenuAt = { path: string; x: number; y: number; from: HTMLElement };

/** ワークスペースの「⋯」メニュー。左メニューの幅で切れないように、画面の一番外側に出す */
function WsMenu({ at, items, onClose }: { at: WsMenuAt; items: { label: string; danger?: boolean; run: () => void }[]; onClose: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  useDismiss(
    true,
    () => {
      onClose();
      if (el.current?.contains(document.activeElement)) at.from.focus();
    },
    ".ws-menu, .ws-more-act",
  );
  useLayoutEffect(() => {
    const box = el.current!;
    const r = box.getBoundingClientRect();
    box.style.left = `${Math.max(8, Math.min(at.x, innerWidth - r.width - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(at.y, innerHeight - r.height - 8))}px`;
    box.querySelector("button")?.focus({ preventScroll: true });
    // 左メニューを動かすと、開いた行から離れてしまうので閉じる
    const onScroll = (e: Event) => !box.contains(e.target as Node) && onClose();
    addEventListener("scroll", onScroll, true);
    return () => removeEventListener("scroll", onScroll, true);
  }, [at]);
  return createPortal(
    <div
      class="menu ctx-menu ws-menu"
      role="menu"
      tabIndex={-1}
      ref={el}
      onKeyDown={(e) => {
        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const all = [...el.current!.querySelectorAll("button")];
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus();
      }}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          class={it.danger ? "danger" : ""}
          onClick={() => {
            onClose();
            it.run();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** Enter で確定、Esc で取り消し（null）。フォーカスが外れたら確定 */
function NameInput({ initial, placeholder, onDone }: { initial: string; placeholder?: string; onDone: (v: string | null) => void }) {
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      class="ws-input"
      value={initial}
      placeholder={placeholder}
      maxLength={100}
      ref={(el) => {
        if (el && document.activeElement !== el) {
          el.focus();
          el.select();
        }
      }}
      onKeyDown={(e) => {
        if (isImeKey(e)) return;
        if (e.key === "Enter") {
          // 確定で新しいページの題名欄にフォーカスが移るので、この Enter が改行（→空白）として題名に入らないようにする
          e.preventDefault();
          finish((e.target as HTMLInputElement).value);
        }
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish((e.target as HTMLInputElement).value)}
    />
  );
}
