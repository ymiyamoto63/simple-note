import { Icon } from "../../kit/icons";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { normalizeWorkspace } from "../../../shared/frontmatter";
import { navigate } from "../../kit/router";
import { addWorkspace, copyPages, currentNotebook, deletePage, deleteWorkspace, getWorkspaceTick, movePages, moveWorkspace, notebooks, recordUndo, renameWorkspace, resetOrder, resetWorkspaceOrder, restorePage, setNotebook, showNotebook, state, TEMPLATE_FOLDER, undo, workspaces } from "../../store";
import { importNotes, pickNotes } from "../transfer/importNotes";
import { ancestors } from "../../../shared/frontmatter";
import { type Spot, type WsNode, buildTree, droppedInto, isUnder, lastName, movedFolder, parentOf, summaryPath } from "../../note/workspace";
import { flashWorkspace, shrinkPageRow } from "../../kit/feel";
import { carry } from "./carry";
import { useStore } from "../../store/useStore";
import { currentFolder, newPage } from "../page/newPage";
import { addCommands } from "../../kit/commands";
import { confirmRemove } from "../../kit/confirmRemove";
import { errorText } from "../../kit/errorText";
import { toast } from "../../kit/toast";
import { useDone } from "../../kit/useDone";
import { isMac, isTypingTarget } from "../../kit/util";
import { NameInput } from "./NameInput";
import { NotebookDialog } from "./NotebookDialog";
import { WsMenu, type WsMenuAt, type WsMenuItem } from "./WsMenu";

/** 未分類（ワークスペースなし）の開閉に使うキー。ワークスペース名には使えない文字 */
const LOOSE = "\u0000";
/** 1つのワークスペースで最初に並べるページ数。多いワークスペースでも描画を軽く保つ */
const SHOW = 50;
const DRAG_TYPE = "application/x-note-page";
const DRAG_WS = "application/x-note-workspace";
/** 落とす所を閉じたワークスペースの上で止めた時に、開くまでの時間 */
const PEEK_MS = 600;
/** 落とす所。at があればページの間かワークスペースの間、無ければワークスペースの中（null は未分類。ワークスペースを落とす時は一番上の段） */
type Drop = { folder: string | null; at?: Spot };
const sameDrop = (a: Drop | null, b: Drop | null) => a === b || (!!a && !!b && a.folder === b.folder && a.at?.id === b.at?.id && a.at?.after === b.at?.after);
const find = (nodes: WsNode[], path: string): WsNode | undefined => {
  const n = nodes.find((x) => isUnder(path, x.path));
  return !n || n.path === path ? n : find(n.children, path);
};
/** 行の「＋」「⋯」と、見出しのノートブックの切り替え */
type MenuKind = "make" | "more" | "switch";
/** 手で並べたページがあるか */
const ordered = (pages: Page[]) => pages.some((p) => typeof p.position === "number");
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
 * ページが無いワークスペースも、削除するまで残る（note/workspace.ts）。
 */
export function Sidebar({ currentId, onNavigate, onShow, onResize }: { currentId: string | null; onNavigate: () => void; onShow: () => void; onResize: (width: number) => void }) {
  useStore(getWorkspaceTick);
  const tick = getWorkspaceTick();
  const tree = useMemo(() => buildTree(state.pages.values(), state.workspaces, state.workspaceOrder), [tick]);
  /** 見ているノートブック。null は「すべて」 */
  const book = currentNotebook();
  const bookNode = book ? find(tree.roots, book) : undefined;
  /** 左メニューの一番上に並べる物。ノートブックを見ている間は、その中身だけ */
  const roots = book ? (bookNode?.children ?? []) : tree.roots;
  const [open, setOpen] = useState(loadOpen);
  const [more, setMore] = useState(new Set<string>());
  const [renaming, setRenaming] = useState<string | null>(null);
  /** 一番上の段に作る名前の欄を出す所。押したボタンのそばに出す */
  const [adding, setAdding] = useState<"head" | "foot" | null>(null);
  /** 子ワークスペースの名前を入れている親 */
  const [addingIn, setAddingIn] = useState<string | null>(null);
  /** 行の「＋」（作る物を選ぶ）か「⋯」のメニューを開いているワークスペースと、出す位置 */
  const [menu, setMenu] = useState<(WsMenuAt & { kind: MenuKind }) | null>(null);
  /** ノートブックを作る・入れる小窓。into は入れる先で、null なら新しく作る */
  const [booking, setBooking] = useState<{ into: string | null } | null>(null);
  /** 選んだページの移動先を選ぶメニュー */
  const [moving, setMoving] = useState<WsMenuAt | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  /** この画面でつかんでいる物 */
  const [drag, setDrag] = useState<{ ids: string[]; ws?: string } | null>(null);
  /** ドラッグの間だけ開いているワークスペース */
  const [peek, setPeek] = useState(new Set<string>());
  /** まとめて動かすために選んだページ */
  const [selected, setSelected] = useState(new Set<string>());
  /** ふつうのクリックで選んだ（開いた）1ページ */
  const [picked, setPicked] = useState<string | null>(null);
  const [copied, markCopied] = useDone();
  const [clipboard, setClipboard] = useState(new Set<string>());
  const [pickedDestination, setPasteDestination] = useState<string | null>(null);
  // 見えていない所へは貼り付けない
  const pasteDestination = book && !isUnder(pickedDestination, book) ? book : pickedDestination;
  // 切り替えて見えなくなったページを、選んだまま動かしたり消したりしないように
  useEffect(() => {
    setSelected(new Set());
    setPicked(null);
  }, [book]);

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

  /** 中に作るワークスペースの名前の欄を出す。閉じた中にあっても見えるように、親まで開く */
  const askChild = (parent: string) => {
    const now = currentNotebook();
    if (parent === now) return setAdding("head");
    if (now && !isUnder(parent, now)) showNotebook(null);
    setAddingIn(parent);
    setOpen((now) => {
      const next = new Set([...now, ...ancestors(parent)]);
      saveOpen(next);
      return next;
    });
  };

  // 検索欄（Ctrl+K）からも追加できる。左メニューを隠していれば出す
  useEffect(
    () =>
      addCommands(() => {
        const keys = "ワークスペース workspace directory folder ついか 新しいワークスペース 作る 作成 ディレクトリ フォルダ";
        const here = currentFolder();
        return [
          { label: "ワークスペースを追加", keys, run: () => (onShow(), setAdding("head")) },
          { label: "ノートブックを作る", keys: "notebook のーとぶっく まとめる グループ 追加 作成", run: () => setBooking({ into: null }) },
          ...(currentNotebook() ? [{ label: "すべてのワークスペースを表示", keys: "notebook のーとぶっく 切り替え きりかえ ノートブック", run: () => (onShow(), showNotebook(null)) }] : []),
          ...notebooks().filter((ws) => ws !== currentNotebook()).map((ws) => ({ label: `${ws} に切り替える`, hint: "ノートブック", keys: "ノートブック notebook のーとぶっく きりかえ", run: () => (onShow(), showNotebook(ws)) })),
          ...(here && here !== currentNotebook() ? [{ label: `「${here}」の中にワークスペースを追加`, keys: `${keys} 入れ子`, run: () => (onShow(), askChild(here)) }] : []),
        ];
      }),
    [onShow],
  );

  /** 行のボタンの下にメニューを出す。同じボタンをもう一度押すと閉じる */
  const toggleMenu = (e: MouseEvent & { currentTarget: HTMLElement }, path: string, kind: MenuKind) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setMenu(menu?.path === path && menu.kind === kind ? null : { path, kind, x: r.left, y: r.bottom + 4, from: e.currentTarget });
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

  /** 開いている印を、新しい名前に付け替える */
  const follow = (from: string, to: string) => {
    const next = new Set([...open].map((p) => movedFolder(p, from, to) ?? p));
    for (const a of ancestors(parentOf(to))) next.add(a);
    if (open.has(from)) next.add(to);
    setOpen(next);
    saveOpen(next);
    if (book === from) showNotebook(to);
  };

  /** ドラッグした所へワークスペースを移すか、同じ段の中で並べ替える */
  const dropWorkspace = (ws: string, parent: string | null, at?: Spot) => {
    const to = moveWorkspace(ws, parent, at);
    if (to === null) return toast(droppedInto(ws, parent) === null ? "自分の中には移せません" : `移す先に、同じ名前の「${lastName(ws)}」があります`);
    if (to === ws) return; // 並べ替えは、見れば分かる
    follow(ws, to);
    flashWorkspace(to);
    toast(`「${lastName(ws)}」を${parent ? `「${parent}」の中` : "一番上の段"}に移しました`, { label: "元に戻す", run: () => void undo() });
  };

  /** ワークスペースの名前を変える */
  const move = (from: string, to: string | null) => {
    if (!to || to === from) return;
    if (to.startsWith(from + "/")) {
      toast("自分の中には移せません");
      return;
    }
    const n = renameWorkspace(from, to);
    follow(from, to);
    toast(`「${from}」を「${to}」にしました${n ? `（${n}ページ）` : ""}`);
  };

  /** 名前だけを変える（置き場所はそのまま）。名前に / を入れると、その場で入れ子になる */
  const rename = (from: string, raw: string) => {
    setRenaming(null);
    const name = normalizeWorkspace(raw);
    if (name) move(from, join(parentOf(from), name));
  };

  const kindOf = (ws: string) => (notebooks().includes(ws) ? "ノートブック" : "ワークスペース");
  const removeWorkspace = async (ws: string) => {
    const empty = !workspaces().some((x) => x.startsWith(ws + "/")) && ![...state.pages.values()].some((p) => p.folder === ws);
    const text = empty ? "中にページはありません。" : "中のページと子ワークスペースは残り、一段上へ移ります。";
    if (!(await confirmRemove({ title: `${kindOf(ws)}「${ws}」を削除しますか？`, text, ok: "削除" }))) return;
    const n = deleteWorkspace(ws);
    setOpen((now) => {
      const next = new Set([...now].filter((p) => p !== ws && !p.startsWith(ws + "/")));
      saveOpen(next);
      return next;
    });
    toast(n ? `「${ws}」を削除し、${n}ページを移しました` : `「${ws}」を削除しました`);
  };

  const removePage = async (id: string) => {
    const asked = state.pages.get(id);
    if (!asked) return;
    const title = asked.title || "無題";
    const yes = await confirmRemove({
      title: `「${title}」を削除しますか？`,
      ...(asked.etag !== null ? { text: "ゴミ箱へ移動します。30日間は元に戻せます。" } : { final: "まだ保存されていないため、元に戻せません。" }),
      ok: "削除",
    });
    // 答えを待つ間に、保存されたり、ほかの人が消したりしていることがある
    const page = state.pages.get(id);
    if (!yes || !page) return;
    const saved = page.etag !== null;
    shrinkPageRow(page.id);
    const done = deletePage(page.id);
    if (saved) {
      let restoredId: string | null = null;
      recordUndo({
        undo: async () => {
          await done;
          restoredId = await restorePage(id);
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
      saved ? `「${title}」をゴミ箱に移しました` : `「${title}」を削除しました`,
      saved
        ? {
            label: "元に戻す",
            run: () =>
              void done.then(async () => {
                const back = await restorePage(id);
                if (back) navigate(`/p/${back}`);
              }).catch((e) => toast(`元に戻せませんでした。${errorText(e)}`)),
          }
        : undefined,
    );
  };

  // 閉じたワークスペースの上で少し止まると開き、中の好きな位置へ落とせる
  const hovered = drop && !drop.at ? (drop.folder ?? (drag?.ws ? null : LOOSE)) : null;
  useEffect(() => {
    if (hovered === null || open.has(hovered)) return;
    const timer = setTimeout(() => setPeek((p) => new Set([...p, hovered])), PEEK_MS);
    return () => clearTimeout(timer);
  }, [hovered]);

  /** つかんだ物を放した時の片付け */
  const endDrag = () => {
    setDrag(null);
    setDrop(null);
    setPeek(new Set());
  };
  const startDrag = (e: DragEvent, type: string, data: string, label: string, what: { ids: string[]; ws?: string }) => {
    carry(e, type, data, label);
    // つかんだ瞬間に画面を組み替えると、ドラッグが始まらないブラウザがある
    setTimeout(() => setDrag(what));
  };

  const expand = (folder: string | null) => {
    const next = new Set([...open, ...(folder ? ancestors(folder) : [LOOSE])]);
    setOpen(next);
    saveOpen(next);
  };

  const togglePageSelection = (id: string) => {
    setPicked(null);
    setSelected((current) => {
      const next = new Set(current);
      // ふつうに選んだページに、Ctrl+クリックで足していく
      if (!next.size && picked && picked === currentId && picked !== id) next.add(picked);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** 選んだページを動かす時は全部、選んでいないページを動かす時はそのページだけ */
  const together = (id: string) => (selected.has(id) ? [...selected].filter((x) => state.pages.has(x)) : [id]);

  const moveTo = (ids: string[], folder: string | null, at?: Spot) => {
    const title = state.pages.get(ids[0] ?? "")?.title || "無題";
    const inside = ids.every((id) => state.pages.get(id)?.folder === folder);
    const n = movePages(ids, folder, at);
    if (!n) return;
    setSelected(new Set());
    if (inside) return; // 並べ替えは、見れば分かる
    flashWorkspace(folder);
    toast(`${n === 1 ? `「${title}」` : `${n}ページ`}を${folder ? `「${folder}」` : "未分類"}に移しました`, { label: "元に戻す", run: () => void undo() });
  };

  /** 選んだページをまとめてゴミ箱へ */
  const removeSelected = async () => {
    const chosen = () => [...selected].flatMap((id) => state.pages.get(id) ?? []);
    const asked = chosen();
    if (asked.length < 2) return asked[0] && removePage(asked[0].id);
    const lost = asked.filter((p) => p.etag === null).length;
    const yes = await confirmRemove({
      title: `選んだ${asked.length}ページを削除しますか？`,
      items: asked.map((p) => p.title || "無題"),
      final: lost ? `まだ保存されていない${lost}ページは元に戻せません。` : undefined,
      text: lost < asked.length ? "ゴミ箱へ移動します。30日間は元に戻せます。" : undefined,
      ok: `${asked.length}ページを削除`,
    });
    const pages = chosen();
    if (!yes || !pages.length) return;
    const saved = pages.filter((p) => p.etag !== null).map((p) => p.id);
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
      for (const id of saved) {
        const restored = await restorePage(id);
        if (restored) back.push(restored);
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

  /** 空のワークスペースを作る。parent があればその中に */
  const add = (parent: string | null, raw: string) => {
    setAdding(null);
    setAddingIn(null);
    const name = normalizeWorkspace(raw);
    const ws = name && normalizeWorkspace(join(parent, name));
    if (!ws) return;
    if (!addWorkspace(ws)) toast(`「${ws}」はもうあります`);
    expand(ws);
    flashWorkspace(ws);
  };

  /**
   * ワークスペースを放すと入る所。名前の上下の端ならその間、真ん中ならその中。
   * 開いたワークスペースの中身の上では、そのワークスペースのすぐ下（自分の親なら、その中の最後）
   */
  const wsDropOf = (el: Element, y: number): Drop | null => {
    const moving = drag?.ws;
    const allow = (d: Drop | null) => (d && moving && (droppedInto(moving, d.folder) === null || d.at?.id === moving || (!d.at && parentOf(moving) === d.folder)) ? null : d);
    const last = (parent: string | null, nodes: WsNode[]): Drop | null => {
      const n = nodes.filter((x) => x.path !== moving).at(-1);
      return allow(n ? { folder: parent, at: { id: n.path, after: true } } : { folder: parent });
    };
    if (el.closest(".side-head")) return allow({ folder: book });
    const path = el.closest<HTMLElement>("[data-node]")?.dataset.node;
    if (path === undefined) return el.closest(".ws-add, .ws-node") ? last(book, roots) : null; // 一覧の下は、一番上に並ぶ物の最後
    const node = find(tree.roots, path);
    if (!node || (moving && isUnder(path, moving))) return null;
    const row = el.closest("[data-ws]");
    if (!row) return moving && parentOf(moving) === path ? last(path, node.children) : allow({ folder: parentOf(path), at: { id: path, after: true } });
    const box = row.getBoundingClientRect();
    const at = (y - box.top) / box.height;
    if (at < 0.3) return allow({ folder: parentOf(path), at: { id: path, after: false } });
    if (at <= 0.7) return allow({ folder: path });
    // 開いている時は、名前のすぐ下は中身の一番上
    if (!open.has(path) && !peek.has(path)) return allow({ folder: parentOf(path), at: { id: path, after: true } });
    const first = node.children[0];
    return allow(first ? { folder: path, at: { id: first.path, after: false } } : { folder: path });
  };

  /** 今の場所で放すと入る所。受け取れない所や、放しても何も変わらない所なら null */
  const dropOf = (e: DragEvent): Drop | null => {
    const types = e.dataTransfer?.types ?? [];
    const pages = types.includes(DRAG_TYPE);
    const ws = types.includes(DRAG_WS);
    if (!pages && !ws && !types.includes("Files")) return null;
    const el = e.target instanceof Element ? e.target : (e.target as Node).parentElement;
    const row = el?.closest<HTMLElement>(".ws-page-row");
    const page = state.pages.get(row?.dataset.page ?? "");
    if (row && page && pages) {
      if (drag?.ids.includes(page.id)) return null;
      const box = row.getBoundingClientRect();
      return { folder: page.folder, at: { id: page.id, after: e.clientY > box.top + box.height / 2 } };
    }
    if (ws) return el ? wsDropOf(el, e.clientY) : null;
    const name = el?.closest<HTMLElement>("[data-ws]")?.dataset.ws;
    // 行と行のすき間では、直前の所のままにする
    if (!page && name === undefined) return el?.closest(".ws-node") ? drop : null;
    const folder = page ? page.folder : name || null;
    if (pages && drag?.ids.every((id) => state.pages.get(id)?.folder === folder)) return null;
    return { folder };
  };

  const onDragOver = (e: DragEvent) => {
    const next = dropOf(e);
    if (!sameDrop(drop, next)) setDrop(next);
    if (!next) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = e.dataTransfer.types.includes("Files") ? "copy" : "move";
  };

  const onDrop = (e: DragEvent) => {
    const to = dropOf(e);
    const opened = to && peek.has(to.folder ?? LOOSE);
    endDrag();
    if (!to) return;
    e.preventDefault();
    e.stopPropagation(); // ページへの添付にしない
    const { folder } = to;
    const ws = e.dataTransfer?.getData(DRAG_WS);
    if (ws) {
      return dropWorkspace(ws, folder, to.at);
    }
    if (opened) expand(folder);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) {
      dispatchEvent(new Event("files-dropped"));
      const notes = files.filter((f) => /\.(?:md|markdown|zip)$/i.test(f.name));
      if (notes.length) void importNotes(notes, folder);
      else toast("左メニューに落とせるのは、Markdown（.md）と zip だけです。ほかのファイルはページに落としてください");
      return;
    }
    moveTo((e.dataTransfer?.getData(DRAG_TYPE) ?? "").split("\n").filter((id) => state.pages.has(id)), folder, to.at);
  };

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

  /** 落とす位置の線を出す所の印 */
  const lineAt = (id: string) => (drop?.at?.id === id ? (drop.at.after ? " is-drop-after" : " is-drop-before") : "");

  const pageLinks = (key: string, pages: Page[]) => {
    const shown = more.has(key) ? pages : pages.slice(0, SHOW);
    return (
      <>
        {shown.map((p) => (
          <div
            class={"ws-page-row" + (p.id === currentId ? " is-current" : "") + (selected.has(p.id) ? " is-selected" : "") + (drag?.ids.includes(p.id) ? " is-dragging" : "") + lineAt(p.id)}
            key={p.id}
            data-page={p.id}
            draggable
            onDragStart={(e) => {
              const ids = together(p.id);
              startDrag(e, DRAG_TYPE, ids.join("\n"), ids.length > 1 ? `${ids.length}ページ` : p.title || "無題", { ids });
            }}
          >
            {/* Ctrl キーの無い、指で使う端末だけに出す */}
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
              draggable={false}
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  togglePageSelection(p.id);
                  e.currentTarget.focus();
                  return;
                }
                setSelected(new Set());
                setPicked(p.id);
                go(e, p.id);
              }}
              onKeyDown={(e) => {
                if (!isDeleteKey(e)) return;
                e.preventDefault();
                void (selected.has(p.id) ? removeSelected() : removePage(p.id));
              }}
              title={`${isMac ? "⌘" : "Ctrl"}+クリックで複数選択、Delete キーで削除`}
            >
              {p.title || "無題"}
            </a>
            <button class="ws-act" title="ページを削除" aria-label={`「${p.title || "無題"}」を削除`} onClick={() => void removePage(p.id)}>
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
    const isOpen = open.has(n.path) || peek.has(n.path);
    return (
      <div class={"ws-node" + (drop && !drop.at && drop.folder === n.path ? " is-drop" : "") + (!drag && clipboard.size > 0 && pasteDestination === n.path ? " is-paste-target" : "") + lineAt(n.path)} key={n.path} data-node={n.path}>
        {renaming === n.path ? (
          <NameInput initial={n.name} onDone={(v) => (v === null ? setRenaming(null) : rename(n.path, v))} />
        ) : (
          <div
            class={"ws-row" + (menu?.path === n.path ? " is-menu" : "") + (drag?.ws === n.path ? " is-dragging" : "")}
            data-ws={n.path}
            draggable
            onDragStart={(e) => startDrag(e, DRAG_WS, n.path, n.name, { ids: [], ws: n.path })}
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
                void removeWorkspace(n.path);
              }}
            >
              <span class={"ws-caret" + (isOpen ? " is-open" : "")}><Icon name="chevron" size={12} /></span>
              {state.notebooks.has(n.path) && parentOf(n.path) === null && <Icon name="book" size={14} />}
              <span class="ws-name">{n.name}</span>
              <span class="ws-count">{n.total}</span>
            </button>
            <button
              class="ws-act ws-more-act"
              title="この中にページかワークスペースを作る"
              aria-label={`「${n.path}」の中に作る`}
              aria-haspopup="menu"
              aria-expanded={menu?.path === n.path && menu.kind === "make"}
              onClick={(e) => toggleMenu(e, n.path, "make")}
            >
              <Icon name="plus" size={15} />
            </button>
            <button
              class="ws-act ws-more-act"
              title="名前の変更・削除など"
              aria-label={`ワークスペース「${n.path}」のメニュー`}
              aria-haspopup="menu"
              aria-expanded={menu?.path === n.path && menu.kind === "more"}
              onClick={(e) => toggleMenu(e, n.path, "more")}
            >
              <Icon name="more" size={15} />
            </button>
          </div>
        )}
        {(isOpen || addingIn === n.path) && (
          <div class="ws-children">
            {addingIn === n.path && <NameInput initial="" placeholder="中に作るワークスペースの名前" onDone={(v) => (v === null ? setAddingIn(null) : add(n.path, v))} />}
            {n.children.map(node)}
            {pageLinks(n.path, n.pages)}
            {!n.children.length && !n.pages.length && addingIn !== n.path && <p class="side-empty">ページはまだありません。</p>}
          </div>
        )}
      </div>
    );
  };

  /** 開いているページがあるノートブック */
  const home = notebooks().find((ws) => isUnder(current?.folder ?? null, ws)) ?? null;

  /** ⋯ メニューの、ノートブックの操作 */
  const notebookItems = (ws: string): WsMenuItem[] => {
    const parent = parentOf(ws);
    if (notebooks().includes(ws))
      return [
        ...(ws === book ? [] : [{ label: "このノートブックに切り替える", run: () => showNotebook(ws) }]),
        { label: "ワークスペースを入れる…", run: () => setBooking({ into: ws }) },
        { label: "ノートブックをやめて、ワークスペースに戻す", run: () => setNotebook(ws, false) },
      ];
    if (parent === null) return ws === TEMPLATE_FOLDER ? [] : [{ label: "ノートブックにする", run: () => (setNotebook(ws, true), toast(`「${ws}」をノートブックにしました。左メニューの上で切り替えられます`)) }];
    return notebooks().includes(parent) ? [{ label: "ノートブックから出す", run: () => dropWorkspace(ws, null) }] : [];
  };

  const nameNew = <NameInput initial="" placeholder="新しいワークスペースの名前" onDone={(v) => (v === null ? setAdding(null) : add(book, v))} />;

  return (
    <nav ref={navRef} class="sidebar" aria-label="ワークスペース" onKeyDown={handleSidebarKeyDown} onDragOver={onDragOver} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDrop(null)} onDrop={onDrop} onDragEnd={endDrag}>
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
      {renaming !== null && renaming === book ? (
        <NameInput initial={book} onDone={(v) => (v === null ? setRenaming(null) : rename(book, v))} />
      ) : (
      <div
        class={"side-head" + (drop && !drop.at && drop.folder === book && (drag?.ws || book) ? " is-drop" : "")}
        data-ws={book ?? undefined}
        title={book ? undefined : "ワークスペースをここへドラッグすると一番上の段に戻ります"}
      >
        <button
          class={"side-switch ws-more-act" + (book ? " is-notebook" : "")}
          title="ノートブックを切り替える"
          aria-label={`ノートブックを切り替える（今は${book ? `「${book}」` : "すべて"}）`}
          aria-haspopup="menu"
          aria-expanded={menu?.kind === "switch"}
          onClick={(e) => toggleMenu(e, "", "switch")}
        >
          {book && <Icon name="book" size={16} />}
          <span class="ws-name">{book ?? "ワークスペース"}</span>
          <Icon name="chevron" size={12} />
        </button>
        <div class="side-head-actions">
          {clipboard.size > 0 && (
            <button class="ws-text-act" title={`選択したペースト先へ貼り付け（${isMac ? "⌘" : "Ctrl"}+V）`} aria-label="ペースト先へ貼り付け" onClick={pasteCopied}>ペースト</button>
          )}
          {book && (
            <button
              class="ws-act is-visible ws-more-act"
              title="名前の変更・削除など"
              aria-label={`ノートブック「${book}」のメニュー`}
              aria-haspopup="menu"
              aria-expanded={menu?.path === book && menu.kind === "more"}
              onClick={(e) => toggleMenu(e, book, "more")}
            >
              <Icon name="more" size={15} />
            </button>
          )}
          <button class="ws-act is-visible" title="ワークスペースを追加" onClick={() => setAdding("head")}>
            <Icon name="plus" size={15} />
          </button>
        </div>
      </div>
      )}
      {book && current && !isUnder(current.folder, book) && (
        <p class="side-away">
          開いているページは{home ? `ノートブック「${home}」` : "このノートブックの外"}にあります。
          <button type="button" onClick={() => showNotebook(home)}>{home ? "切り替える" : "すべてを表示"}</button>
        </p>
      )}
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
          <button class="ws-text-act danger" aria-label="選択したページを削除" onClick={() => void removeSelected()}>削除</button>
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
      {adding === "head" && nameNew}
      {book && !roots.length && !bookNode?.pages.length && !adding && <p class="side-empty">このノートブックは、まだ空です。</p>}
      {!tree.roots.length && !adding && <p class="side-empty">ページを案件やチームごとに分ける置き場所（フォルダ）です。</p>}
      {roots.map(node)}
      {book && bookNode && pageLinks(book, bookNode.pages)}
      {adding === "foot" ? (
        nameNew
      ) : (
        <button class="ws-add" onClick={() => setAdding("foot")}>
          <Icon name="plus" size={15} />
          ワークスペースを追加
        </button>
      )}
      {/* 未分類が空でも、ページをつかんでいる間は落とせるように出す */}
      {!book && (tree.loose.length > 0 || !!drag?.ids.length) && (
        <div class={"ws-node" + (!drag?.ws && drop && !drop.at && !drop.folder ? " is-drop" : "")}>
          <div data-ws="" class={"ws-row is-loose" + (!drag && pasteDestination === null && clipboard.size > 0 ? " is-paste-target" : "")} onClick={() => {
            setPasteDestination(null);
            toggle(LOOSE);
          }}>
            <span class={"ws-caret" + (open.has(LOOSE) || peek.has(LOOSE) ? " is-open" : "")}><Icon name="chevron" size={12} /></span>
            <span class="ws-name">未分類</span>
            <span class="ws-count">{tree.loose.length}</span>
            {ordered(tree.loose) && (
              <button
                class="ws-act ws-more-act"
                title="並び順"
                aria-label="未分類のメニュー"
                aria-haspopup="menu"
                aria-expanded={menu?.path === LOOSE}
                onClick={(e) => toggleMenu(e, LOOSE, "more")}
              >
                <Icon name="more" size={15} />
              </button>
            )}
          </div>
          {(open.has(LOOSE) || peek.has(LOOSE)) && <div class="ws-children">{pageLinks(LOOSE, tree.loose)}</div>}
        </div>
      )}
      {moving && (
        <WsMenu
          at={moving}
          onClose={() => setMoving(null)}
          items={[...workspaces().map((ws) => ({ label: ws, run: () => (moveTo([...selected], ws), expand(ws)) })), { label: "未分類（ワークスペースから外す）", run: () => (moveTo([...selected], null), expand(null)) }]}
        />
      )}
      {menu?.kind === "switch" && (
        <WsMenu
          at={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: "すべて", checked: !book, run: () => showNotebook(null) },
            ...notebooks().map((ws) => ({ label: ws, checked: ws === book, run: () => showNotebook(ws) })),
            { label: "ノートブックを作る…", line: true, run: () => setBooking({ into: null }) },
          ]}
        />
      )}
      {booking && (
        <NotebookDialog
          into={booking.into}
          order={tree.roots.map((n) => n.path)}
          onClose={() => setBooking(null)}
          onDone={(ws, n) => {
            setBooking(null);
            onShow();
            showNotebook(ws);
            toast(booking.into ? `「${ws}」に${n}個のワークスペースを入れました` : `ノートブック「${ws}」を作りました`, { label: "元に戻す", run: () => void undo() });
          }}
        />
      )}
      {menu?.kind === "make" && (
        <WsMenu
          at={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: "この中にページを作る", run: () => create(menu.path) },
            { label: "この中にワークスペースを作る", run: () => askChild(menu.path) },
          ]}
        />
      )}
      {menu?.kind === "more" && (
        <WsMenu
          at={menu}
          onClose={() => setMenu(null)}
          items={menu.path === LOOSE ? [{ label: "名前の順に戻す", run: () => resetOrder(null) }] : [
            { label: "まとめを見る", run: () => (navigate(summaryPath(menu.path)), onNavigate()) },
            { label: "名前を変える", run: () => setRenaming(menu.path) },
            ...([...state.pages.values()].some((p) => p.folder === menu.path && ordered([p])) ? [{ label: "ページを名前の順に戻す", run: () => resetOrder(menu.path) }] : []),
            ...([...state.workspaceOrder.keys()].some((ws) => parentOf(ws) === parentOf(menu.path)) ? [{ label: "同じ段のワークスペースを名前の順に戻す", run: () => resetWorkspaceOrder(parentOf(menu.path)) }] : []),
            { label: "この中にワークスペースを作る", run: () => askChild(menu.path) },
            { label: "この中に Markdown を取り込む", run: () => pickNotes(menu.path) },
            ...notebookItems(menu.path),
            { label: `${kindOf(menu.path)}を削除`, danger: true, run: () => (menu.from.focus(), void removeWorkspace(menu.path)) },
          ]}
        />
      )}
      <div class="side-foot">
        {([
          ["/help", "使い方"],
          ["/settings", "設定"],
          ["/trash", "ゴミ箱"],
        ] as const).map(([href, label]) => (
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
