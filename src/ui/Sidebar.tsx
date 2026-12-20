import { Icon } from "./icons";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../shared/types";
import { normalizeWorkspace } from "../../shared/frontmatter";
import { navigate } from "../lib/router";
import { editPage, getTick, renameWorkspace, state } from "../lib/store";
import { ancestors, buildTree, movedFolder, type WsNode } from "../lib/workspace";
import { newPage } from "./App";
import { toast } from "./toast";

/** 未分類（ワークスペースなし）の開閉に使うキー。ワークスペース名には使えない文字 */
const LOOSE = "\u0000";
/** 1つのワークスペースで最初に並べるページ数。多いワークスペースでも描画を軽く保つ */
const SHOW = 50;
const DRAG_TYPE = "application/x-note-page";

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
export function Sidebar({ currentId, onNavigate }: { currentId: string | null; onNavigate: () => void }) {
  const tick = getTick();
  const tree = useMemo(() => buildTree(state.pages.values()), [tick]);
  const [open, setOpen] = useState(loadOpen);
  const [more, setMore] = useState(new Set<string>());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [dropAt, setDropAt] = useState<string | null>(null);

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

  const rename = (from: string, raw: string) => {
    setRenaming(null);
    const to = normalizeWorkspace(raw);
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

  const addWorkspace = (raw: string) => {
    setAdding(false);
    const ws = normalizeWorkspace(raw);
    if (!ws) return;
    // ワークスペースはページの置き場所なので、作る時に最初のページも作る
    create(ws);
  };

  const dropTo = (e: DragEvent, folder: string | null) => {
    e.preventDefault();
    setDropAt(null);
    const id = e.dataTransfer?.getData(DRAG_TYPE);
    const p = id ? state.pages.get(id) : undefined;
    if (!p || p.folder === folder) return;
    editPage(p.id, { folder });
    toast(`「${p.title || "無題"}」を${folder ? `「${folder}」` : "未分類"}に移しました`);
  };
  const dropProps = (key: string, folder: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropAt !== key) setDropAt(key);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropAt((d) => (d === key ? null : d));
    },
    onDrop: (e: DragEvent) => dropTo(e, folder),
  });

  const pageLinks = (key: string, pages: Page[]) => {
    const shown = more.has(key) ? pages : pages.slice(0, SHOW);
    return (
      <>
        {shown.map((p) => (
          <a
            class={"ws-page" + (p.id === currentId ? " is-current" : "")}
            href={`/p/${p.id}`}
            draggable
            onDragStart={(e) => {
              e.dataTransfer!.setData(DRAG_TYPE, p.id);
              e.dataTransfer!.effectAllowed = "move";
            }}
            onClick={(e) => go(e, p.id)}
          >
            {p.title || "無題"}
          </a>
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
      <div class={"ws-node" + (dropAt === n.path ? " is-drop" : "")} key={n.path} {...dropProps(n.path, n.path)}>
        {renaming === n.path ? (
          <NameInput initial={n.path} onDone={(v) => (v === null ? setRenaming(null) : rename(n.path, v))} />
        ) : (
          <div class="ws-row" onClick={() => toggle(n.path)} onDblClick={() => setRenaming(n.path)} title="ダブルクリックで名前を変える（/ で入れ子）">
            <span class={"ws-caret" + (isOpen ? " is-open" : "")}><Icon name="chevron" size={12} /></span>
            <span class="ws-name">{n.name}</span>
            <span class="ws-count">{n.total}</span>
            <button
              class="ws-act"
              title="名前を変える"
              onClick={(e) => {
                e.stopPropagation();
                setRenaming(n.path);
              }}
            >
              <Icon name="pencil" size={14} />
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
          </div>
        )}
        {isOpen && (
          <div class="ws-children">
            {n.children.map(node)}
            {pageLinks(n.path, n.pages)}
          </div>
        )}
      </div>
    );
  };

  return (
    <nav class="sidebar" aria-label="ワークスペース">
      <div class="side-head">
        <span>ワークスペース</span>
        <button class="ws-act is-visible" title="新しいワークスペース" onClick={() => setAdding(true)}>
          <Icon name="plus" size={15} />
        </button>
      </div>
      {adding && <NameInput initial="" placeholder="名前（/ で入れ子: 開発/設計）" onDone={(v) => (v === null ? setAdding(false) : addWorkspace(v))} />}
      {tree.roots.map(node)}
      {tree.loose.length > 0 && (
        <div class={"ws-node" + (dropAt === LOOSE ? " is-drop" : "")} {...dropProps(LOOSE, null)}>
          <div class="ws-row is-loose" onClick={() => toggle(LOOSE)}>
            <span class={"ws-caret" + (open.has(LOOSE) ? " is-open" : "")}><Icon name="chevron" size={12} /></span>
            <span class="ws-name">未分類</span>
            <span class="ws-count">{tree.loose.length}</span>
          </div>
          {open.has(LOOSE) && <div class="ws-children">{pageLinks(LOOSE, tree.loose)}</div>}
        </div>
      )}
      {!tree.roots.length && !adding && <p class="side-empty">ページの置き場所を作れます。上の ＋ から。</p>}
    </nav>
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
        if (e.isComposing) return;
        if (e.key === "Enter") finish((e.target as HTMLInputElement).value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish((e.target as HTMLInputElement).value)}
    />
  );
}
