import { Icon } from "../../kit/icons";
import { useVisible } from "../../kit/useVisible";
import { openCopilot, sendToCopilot } from "../copilot/window";
import type { EvmTarget, PanelKind } from "../copilot/domain/panels";
import { Backlinks } from "./Backlinks";
import { ConflictPanel } from "./ConflictPanel";
import { useEditor } from "./editorModule";
import { PageInfo } from "./PageInfo";
import { PageMenu } from "./PageMenu";
import { Toc } from "./Toc";
import { FIRST_TEMPLATES } from "../templates/domain/firstTemplates";
import { summaryPath } from "../../note/workspace";
import { useFileDrop } from "./useFileDrop";
import { useSplit } from "./useSplit";
import { lazy, Suspense } from "preact/compat";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isImeKey } from "../../kit/ime";
import type { EditorView } from "@codemirror/view";
import type { SavedToggles } from "../../editor/env";
import { currentAnchor, navigate, pageUrl, setAnchor, setScrollProbe, takeRestore, useAnchor } from "../../kit/router";
import { onJump, takeJump } from "../../store/jump";
import { evmTables } from "../evm/domain/timesheet";
import { findHeading, headingsOf } from "../../note/headings";
import { sectionAt, takeOut } from "../../note/takeOut";
import { copyText } from "../../kit/clipboard";
import {
  createPage,
  deletePage,
  moveHeadings,
  pastBody,
  editPage,
  editorsOf,
  keepUndoState,
  storeUndoStates,
  undoStateOf,
  loadToggles,
  pingEditing,
  pull,
  replaceInPage,
  restoreFromHistory,
  saveToggles,
  state,
  subscribePage,
  touchRecent,
  watchPresence,
  markNoticesRead,
  templates,
  fillTemplate,
  TEMPLATE_FOLDER,
  getTick,
  getWorkspaceTick,
  workspaces,
  getReferenceTick,
  hiddenTotals,
  pins,
  people,
  setViewing,
  takeSeen,
} from "../../store";
import { flashWorkspace, stick } from "../../kit/feel";
import { errorText } from "../../kit/errorText";
import { toast } from "../../kit/toast";
import { useDone } from "../../kit/useDone";
import { isBlankNote, newNoteBody } from "../../note/newNote";
import { LastEdit } from "./LastEdit";
import { WorkspaceInput } from "../workspace/WorkspaceInput";
import { uploadFile } from "../files/upload";
import { useStore } from "../../store/useStore";
import { History } from "../history/History";
import { Attachments } from "../files/Attachments";
import { PdfView } from "../files/PdfView";
import type { DevTemplate } from "../templates/domain/devTemplates";
import { ImageView } from "../files/ImageView";
import { canDraw, ImageEdit } from "../files/ImageEdit";
import { SlideView } from "../slides/SlideView";
import { ratesOf } from "../evm/domain/rates";
import { timesheetsOf } from "../evm/domain/timesheet";
import { glossaryOf } from "../glossary/domain/glossary";
import { DiagramView } from "../diagrams/DiagramView";
import { lightForNow } from "../../kit/theme";
import { FormatBar } from "./FormatBar";
import { useDismiss } from "../../kit/useDismiss";
import { fitHeight, isTypingTarget, nameOf } from "../../kit/util";
import { copilotPrompts, copilotUrl, openPromptPage } from "../copilot/promptPage";

const PagePanel = lazy(() => import("../copilot/PagePanel").then((m) => ({ default: m.PagePanel })));

export function PageView({ id }: { id: string }) {
  useStore();
  const page = state.pages.get(id);
  const host = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => fitHeight(titleRef.current), [page?.title]);
  const viewRef = useRef<EditorView | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const article = useRef<HTMLElement>(null);
  const [missingChecked, setMissingChecked] = useState(false);
  const exists = !!page;
  const [pdf, setPdf] = useState<{ url: string; name: string } | null>(null);
  const [diagram, setDiagram] = useState<string | null>(null);
  const [image, setImage] = useState<{ url: string; alt: string; src: string; edit?: boolean } | null>(null);
  const [slides, setSlides] = useState(false);
  const [info, setInfo] = useState(false);
  /** 前に見た時からの変更。at は次に見せる場所の番号 */
  const [changes, setChanges] = useState<{ count: number; added: number; removed: number; at: number } | null>(null);
  /** Copilot との受け渡し。part は選んだ部分（選んでいなければ空）、from はその位置 */
  const [copilot, setCopilot] = useState<{ kind: PanelKind; part: string; from: number; evm?: EvmTarget } | null>(null);
  const startCopilot = (kind: PanelKind, evm?: EvmTarget) => {
    const v = viewRef.current;
    const { from = 0, to = 0 } = v?.state.selection.main ?? {};
    const part = v?.state.sliceDoc(from, to).trim() ?? "";
    setCopilot({ kind, part, from, evm });
  };
  const visible = useVisible();

  useEffect(() => {
    if (!exists) void pull().then(() => setMissingChecked(true));
  }, [exists]);

  const mod = useEditor();

  /** 左右に並べている時の、記号のままの側 */
  const rawHost = useRef<HTMLDivElement>(null);
  const rawRef = useRef<EditorView | null>(null);
  /** 並べる・やめるで行の折り返しが変わっても、読んでいた所を保つ */
  const keepSpot = useRef<(() => void) | null>(null);
  const { split, wide, label: splitLabel, toggle: toggleSplit } = useSplit(() => {
    const v = viewRef.current;
    if (!v || !mod) return;
    const spot = mod.scrollSpot(v);
    keepSpot.current = () => viewRef.current === v && mod.restoreSpot(v, spot);
  });

  useEffect(() => {
    const p = state.pages.get(id);
    if (!p || !host.current || !mod) return;
    const { createEditor, applyRemoteDoc, loadToggleState, refreshEvm } = mod;
    touchRecent(id);
    let toggles: SavedToggles = {};
    let lastTyped = 0;
    let lastPing = 0;
    const view = createEditor({
      parent: host.current,
      doc: p.body,
      saved: undoStateOf(id),
      env: {
        pageId: id,
        pages: () => state.pages.values(),
        hasPage: (p) => state.pages.has(p),
        navigate,
        takeOut: (from, to) => takeOutPage(from, to),
        createPage: (title) => createPage({ title, body: newNoteBody(), folder: state.pages.get(id)?.folder }),
        upload: (file) =>
          uploadFile(file).catch((e) => {
            const why = errorText(e);
            toast(`「${file.name || "画像"}」を添付できませんでした。${why}`);
            throw new Error(why);
          }),
        replaceInPage: (from, to) => replaceInPage(id, from, to),
        people,
        openImage: (url, alt, src) => setImage({ url, alt, src }),
        me: () => state.me,
        glossary: () => glossaryOf(state.pages.values(), TEMPLATE_FOLDER),
        rates: () => ratesOf(state.pages.values(), TEMPLATE_FOLDER),
        timesheets: () => timesheetsOf(state.pages.values(), TEMPLATE_FOLDER),
        pastBody: (day) => pastBody(id, day, () => viewRef.current === view && refreshEvm(view)),
        watchPage: subscribePage,
        openDiagram: setDiagram,
        editInfo: () => setInfo(true),
        openPdf: (url, name) => setPdf({ url, name }),
        title: () => state.pages.get(id)?.title ?? "",
        copilot: {
          prompts: copilotPrompts,
          send: (prompt, vars) => void sendToCopilot(prompt, vars, copilotUrl()),
          open: () => openCopilot(copilotUrl()),
          editPrompts: openPromptPage,
          start: startCopilot,
        },
        totals: {
          isHidden: (table, part) => hiddenTotals.has(`${id}\n${table}\n${part}`),
          setHidden: (table, part, on) => hiddenTotals.set(`${id}\n${table}\n${part}`, on),
        },
        toggles: { get: () => toggles, save: (v) => saveToggles(id, (toggles = v)) },
      },
      onChange: (body) => {
        editPage(id, { body });
        lastTyped = Date.now();
        if (lastTyped - lastPing > 15_000) {
          lastPing = lastTyped;
          pingEditing(id);
        }
      },
      onFocusTitle: () => titleRef.current?.focus(),
    });
    viewRef.current = view;
    setScrollProbe(() => mod.scrollSpot(view));
    const restore = takeRestore();
    const jump = takeJump(id);
    // トグルの開閉状態は人ごと・端末ごと。読み込みを待たずにエディタを出し、届いたら反映する
    void loadToggles(id).then((v) => {
      if (viewRef.current !== view) return;
      toggles = v;
      view.dispatch({ effects: loadToggleState.of(v) });
      // 開閉で高さが変わるので、見せる場所へはその後に移る
      if (restore) mod.restoreSpot(view, restore);
      else if (jump) mod.jumpTo(view, jump);
    });
    const anchor = currentAnchor();
    if (!restore && !jump) scrollTo(0, 0);
    if (anchor && !restore && !jump) requestAnimationFrame(() => goHeading(anchor, false));
    else if (!p.title && isBlankNote(p.body)) titleRef.current?.focus();
    else if (isBlankNote(p.body)) {
      // 作成日時だけの新規ノートは日時の下から書き始める
      if (p.body) view.dispatch({ selection: { anchor: view.state.doc.length } });
      view.focus();
    }
    // 中身のあるページは読む状態で開く。うっかり押したキーが本文に入って全員に届くのを防ぎ、スマホでキーボードも出さない。
    // 左メニューなど、押した所に残ったフォーカスはページへ移す（矢印やスペースで画面が動く）
    else article.current?.focus({ preventScroll: true });
    const unsub = subscribePage(id, (np, remote) => {
      if (remote && state.pages.has(id)) applyRemoteDoc(view, np.body);
    });
    const unwatch = watchPresence(id, () => Date.now() - lastTyped < 30_000);
    const keepUndo = () => keepUndoState(id, state.pages.has(id) && mod.saveState(view));
    const onLeave = () => (keepUndo(), storeUndoStates());
    addEventListener("pagehide", onLeave);
    return () => {
      removeEventListener("pagehide", onLeave);
      mod.finishCell(view); // 書きかけの表のセルを捨てない
      setScrollProbe(null);
      unsub();
      unwatch();
      keepUndo();
      view.destroy();
      viewRef.current = null;
    };
  }, [id, exists, mod]);

  // main のエディタを作った後に動くよう、上の useEffect より下に置く
  useEffect(() => {
    const main = viewRef.current;
    const pair = split && main && rawHost.current && mod ? mod.openSplit(main, rawHost.current, () => titleRef.current?.focus()) : null;
    rawRef.current = pair?.raw ?? null;
    keepSpot.current?.();
    keepSpot.current = null;
    return () => {
      pair?.close();
      rawRef.current = null;
    };
  }, [id, exists, mod, split]);

  useEffect(() => {
    const onUndo = (e: Event) => viewRef.current && mod?.undoEdit(viewRef.current, (e as CustomEvent<boolean>).detail);
    addEventListener("edit-undo", onUndo);
    return () => removeEventListener("edit-undo", onUndo);
  }, [mod]);

  // 印刷（⋯ メニューと Ctrl/Cmd+P）。題名と本文だけを、記号や操作の部品なしで紙に出す
  const printing = useRef(false);
  const print = async () => {
    const v = viewRef.current;
    if (!v || !mod || printing.current) return;
    printing.current = true;
    const back = lightForNow(); // 図も明るい配色で描き直す
    let restore: (() => void) | undefined;
    try {
      restore = await mod.prepareForPrint(v);
      window.print();
    } finally {
      restore?.();
      back();
      printing.current = false;
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "p" || !viewRef.current) return;
      e.preventDefault();
      if (!e.repeat) void print();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  // 読んでいる時（本文にカーソルが無い時）のキー。Enter で書き始め、Ctrl/Cmd+F は本文全体を探せるアプリの検索を開く
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      if (!v || !mod || e.isComposing || e.defaultPrevented || e.shiftKey || e.altKey || isTypingTarget(e.target)) return;
      if (document.querySelector(".palette-backdrop, .drawer-backdrop, .image-view, .diagram-view, .slides, .notice-pop, .menu")) return;
      const cmd = e.metaKey || e.ctrlKey;
      if (cmd && e.key.toLowerCase() === "f") {
        e.preventDefault();
        mod.openFind(v);
      } else if (!cmd && e.key === "Enter" && !e.repeat && (e.target === document.body || e.target === article.current)) {
        e.preventDefault();
        mod.startWriting(v);
      } else if (e.key === "Escape") mod.clearHits(v);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  /** 選んだ所（選んでいなければ、カーソルのある見出しの節）を新しいページに切り出し、リンクを残す */
  const takeOutPage = (from: number, to: number) => {
    const v = viewRef.current;
    const now = state.pages.get(id);
    if (!v || !mod || !now) return;
    mod.finishCell(v);
    const doc = v.state.doc.toString();
    const place = from === to ? sectionAt(doc, from) : { from, to };
    if (!place) return toast("切り出したい所を選ぶか、見出しの下にカーソルを置いてから、もう一度選んでください");
    const cut = takeOut(doc, place.from, place.to);
    if (!cut) return toast("ここは切り出せません。コードブロックやトグルは、全体を選んでください");
    const p = createPage({ title: cut.title, body: newNoteBody() + cut.body, folder: now.folder });
    mod.rewriteDoc(v, `${doc.slice(0, cut.from)}${cut.before}[${cut.title.replace(/[[\]]/g, "")}](/p/${p.id})${doc.slice(cut.to)}`);
    const linksBack = moveHeadings(id, p.id, cut.headings, cut.headings[0] === cut.title ? cut.title : "");
    const after = v.state.doc.toString();
    toast(`「${cut.title}」を新しいページにしました`, {
      label: "元に戻す",
      run: () => {
        if (viewRef.current !== v || v.state.doc.toString() !== after) return toast("その後に本文が変わったので、まとめて戻せません。「履歴」から前の版に戻せます");
        linksBack();
        mod.undoEdit(v, true);
        void deletePage(p.id);
      },
    });
  };

  /** 見出しへ移動。URL の # も合わせる（そのままアドレス欄からコピーしても見出しの位置で開ける） */
  const goHeading = (text: string, updateUrl = true) => {
    const v = viewRef.current;
    if (!v || !mod) return;
    const h = findHeading(v.state.doc.toString(), text);
    if (!h) return toast(`見出し「${text}」は、このページに見つかりません。名前が変わったか、消されています`);
    mod.scrollToLine(v, h.line);
    if (updateUrl) setAnchor(id, h.text);
  };
  /** 目次でドラッグした節を動かす */
  const moveInToc = (line: number, before: number) => {
    const v = viewRef.current;
    if (!v || !mod) return;
    mod.finishCell(v);
    if (!mod.moveSection(v, line, before)) return;
    const after = v.state.doc;
    toast("見出しを中身ごと動かしました", {
      label: "元に戻す",
      run: () => (viewRef.current === v && v.state.doc.eq(after) ? mod.undoEdit(v, true) : toast("その後に本文が変わったので、ここからは戻せません。本文で Ctrl+Z を押してください")),
    });
  };
  // 同じページ内の見出しリンク（/p/ID#見出し）をたどった時
  const anchorNow = useAnchor();
  useEffect(() => {
    if (!viewRef.current || !mod) return; // 開いた時の位置はエディタを作る時に決める
    const restore = takeRestore();
    if (restore) mod.restoreSpot(viewRef.current, restore);
    else if (anchorNow) goHeading(anchorNow, false);
  }, [anchorNow]);
  // 開いているページの中を、検索・お知らせから指した時
  useEffect(
    () =>
      onJump(() => {
        const view = viewRef.current;
        const jump = view && takeJump(id);
        if (jump) mod?.jumpTo(view, jump);
      }),
    [id, mod],
  );

  // 見ていない間に変わっていたら、変わった行に色を付ける。タブを裏に置いていた間の分も、戻ってきた時に出す
  useEffect(() => {
    setViewing(exists && visible ? id : null);
    return () => setViewing(null);
  }, [id, exists, visible]);
  const changedAway = state.unseen.has(id);
  useEffect(() => {
    if (!exists || !mod || !visible || !changedAway) return;
    void takeSeen(id).then((before) => {
      const v = viewRef.current;
      if (before === null || !v) return;
      const c = mod.markChanges(v, before);
      setChanges(c && { ...c, at: 0 });
    });
  }, [id, exists, mod, visible, changedAway]);
  /** コピーできたら、押したボタン自身が ✓ に変わる（key は押したボタン） */
  const [copied, markCopied] = useDone();
  const copyLink = async (key: string, heading?: string) => {
    const ok = await copyText(pageUrl(id, heading));
    if (ok) markCopied(key);
    else toast("コピーできませんでした");
    return ok;
  };
  const [tocOpen, setTocOpen] = useState(false);
  useDismiss(tocOpen, () => setTocOpen(false), ".toc, .toc-toggle");
  const headings = useMemo(() => (page ? headingsOf(page.body) : []), [page?.body]);
  // 描いた表の有無では決めない。画面の外の表は描かれないので、送るたびに幅が変わってしまう
  const hasEvm = useMemo(() => !!page?.body.includes("工数") && evmTables(page.body).length > 0, [page?.body]);

  const dragging = useFileDrop(id, mod, viewRef);

  const tick = getTick();
  const references = getReferenceTick(id);
  const glossary = useMemo(() => glossaryOf(state.pages.values(), TEMPLATE_FOLDER), [references]);
  useEffect(() => {
    if (viewRef.current) mod?.refreshTerms(viewRef.current);
  }, [glossary, mod]);
  // 単価表や実績表が（ほかの人の手で）変わったら、工数管理表の数字を出し直す
  const [rates, sheets] = useMemo(() => [ratesOf(state.pages.values(), TEMPLATE_FOLDER), timesheetsOf(state.pages.values(), TEMPLATE_FOLDER)] as const, [references]);
  useEffect(() => {
    if (viewRef.current) mod?.refreshEvm(viewRef.current);
  }, [rates, sheets, mod]);
  // リンク先のページが消えた・戻った時に、リンクの見た目を直す
  const gone = useMemo(() => [...(page?.body.matchAll(/\]\(\/p\/([\w-]+)/g) ?? [])].flatMap(([, to = ""]) => (state.pages.has(to) ? [] : [to])).join(), [references, page?.body]);
  useEffect(() => {
    if (viewRef.current) mod?.refreshLinks(viewRef.current);
  }, [gone, mod]);
  // 開いているページのお知らせは既読にする
  useEffect(() => {
    if (visible) markNoticesRead(id);
  }, [id, tick, visible]);
  const blank = !!page && isBlankNote(page.body);
  // テンプレートを作る画面では、開発文書のひな形だけを出す（{{日付}} などは埋めずに入れる）
  const makingTemplate = page?.folder === TEMPLATE_FOLDER;
  const tpls = blank && !makingTemplate ? templates() : [];
  /** 開発文書のテンプレート。押した時に読み込む */
  const [devTpls, setDevTpls] = useState<DevTemplate[] | null>(null);
  const templateName = (title: string) => title.replace(/\{\{[^}]*\}\}/g, "").trim();
  const loadDevTemplates = () => import("../templates/domain/devTemplates").then((m) => m.DEV_TEMPLATES);
  const startDevTemplate = async (name: string) => {
    const t = (await loadDevTemplates()).find((d) => d.name === name);
    // 読み込む間に書き始めていたら、消さない
    const now = state.pages.get(id);
    if (t && now && isBlankNote(now.body)) applyTemplate(t);
  };
  /** 議事録は別の画面で作る。作ったばかりで何も書いていないこのページは、残さない */
  const startRecap = () => {
    navigate("/minutes", true);
    if (state.mine.has(id) && page && !page.title.trim() && isBlankNote(page.body)) void deletePage(id);
  };
  const isOwn = (name: string) => tpls.some((t) => templateName(t.title) === name);
  const applyTemplate = (t: { title: string; body: string }) => {
    if (!page) return;
    const title = page.title.trim() || (makingTemplate ? t.title : fillTemplate(t.title, ""));
    const body = makingTemplate ? t.body : fillTemplate(t.body, title);
    editPage(id, { title, body });
    if (viewRef.current && mod) mod.applyRemoteDoc(viewRef.current, body);
    viewRef.current?.focus();
  };

  const folders = useMemo(() => workspaces(), [getWorkspaceTick()]);

  if (!page) {
    return (
      <div class="notfound">
        {missingChecked ? (
          <>
            <p>このページは見つかりません。削除されたか、まだ同期されていません。</p>
            <a href="/trash" onClick={(e) => (e.preventDefault(), navigate("/trash"))}>
              ゴミ箱を見る
            </a>
          </>
        ) : (
          <p class="muted">同期中…</p>
        )}
      </div>
    );
  }

  /** 取り込んだ所を見せて、すぐ戻せるようにする */
  const applyCopilot = (rewrite: (body: string) => string | null, message: string, line: string) => {
    const v = viewRef.current;
    if (!v || !mod) return;
    mod.finishCell(v);
    const next = rewrite(v.state.doc.toString());
    if (next === null) return toast("元の文章が書き換わっていて、入れられませんでした。もう一度選んでからやり直してください");
    mod.rewriteDoc(v, next);
    setCopilot(null);
    mod.jumpTo(v, { line });
    toast(message, {
      label: "元に戻す",
      run: () => {
        if (viewRef.current === v && v.state.doc.toString() === next) mod.undoEdit(v, true);
        else toast("その後に本文が変わったので、まとめて戻せません。「履歴」から前の版に戻せます");
      },
    });
  };

  const unsent = state.outbox.get(id);
  const conflict = unsent?.conflict;
  const editors = editorsOf(id);

  const content = (
    <article class="page" ref={article} tabIndex={-1}>
      <div class="page-meta">
        <WorkspaceInput
          key={id}
          value={page.folder ?? ""}
          all={folders}
          onChange={(v) => {
            editPage(id, { folder: v });
            const folder = state.pages.get(id)?.folder ?? null;
            if (folder !== page.folder) flashWorkspace(folder);
          }}
        />
        {page.folder && (
          <button class="ghost small folder-summary" title={`「${page.folder}」の最近の更新・やること・未決を1画面で見ます`} onClick={() => navigate(summaryPath(page.folder ?? ""))}>
            まとめ
          </button>
        )}
        <span class="spacer" />
        {editors.length > 0 && (
          <span class="presence" title="同時に編集すると、保存時に自動で統合します">
            <span class="presence-dot" />
            {editors.map((e) => nameOf(e.name)).join("、")}さんが編集中
          </span>
        )}
        {wide && (
          <button class={"icon split-toggle" + (split ? " is-on" : "")} title={splitLabel} aria-pressed={split} onClick={toggleSplit}>
            <Icon name="split" />
          </button>
        )}
        {headings.length >= 2 && (
          <button class={"icon toc-toggle" + (tocOpen ? " is-on" : "")} title="目次" aria-expanded={tocOpen} aria-controls="page-toc" onClick={() => setTocOpen(!tocOpen)}>
            <Icon name="toc" />
          </button>
        )}
        <button class={"icon" + (pins.has(id) ? " is-on" : "")} title="ピン留め（自分だけ）" aria-pressed={pins.has(id)} onClick={(e) => {
            const on = !pins.has(id);
            pins.set(id, on);
            if (on) stick(e.currentTarget.querySelector(".ic"));
          }}>
          <Icon name="pin" filled={pins.has(id)} />
        </button>
        <PageMenu
          page={page}
          copied={copied === "page"}
          onCopyLink={() => copyLink("page")}
          onFind={() => viewRef.current && mod?.openFind(viewRef.current)}
          onHistory={() => setShowHistory(true)}
          onFiles={() => setShowFiles(true)}
          onSlides={() => setSlides(true)}
          onTakeOut={() => {
            const v = rawRef.current ?? viewRef.current;
            const { from = 0, to = 0 } = v?.state.selection.main ?? {};
            takeOutPage(from, to);
          }}
          onEditInfo={() => setInfo(true)}
          onPrint={() => void print()}
          onCopilot={(kind) => startCopilot(kind)}
        />
      </div>
      {/* 長い題名もスマホで切れずに折り返すよう textarea にする（改行は入れさせない） */}
      <textarea
        ref={titleRef}
        class="title-input"
        rows={1}
        value={page.title}
        placeholder="無題"
        onInput={(e) => {
          const el = e.target as HTMLTextAreaElement;
          if (el.value.includes("\n")) el.value = el.value.replace(/\r?\n/g, " ");
          editPage(id, { title: el.value });
          fitHeight(el);
        }}
        onKeyDown={(e) => {
          const el = e.currentTarget;
          // ↓ は1行に収まっている時か末尾にいる時だけエディタへ（折り返した題名の中では普通に下の行へ）
          const down = e.key === "ArrowDown" && (el.selectionEnd === el.value.length || el.scrollHeight < 70);
          if ((e.key === "Enter" || down) && !isImeKey(e)) {
            e.preventDefault();
            // keydown 中にフォーカスを移すと、この Enter がエディタに改行として入るので次のタスクで移す
            setTimeout(() => {
              const v = viewRef.current;
              if (v) {
                v.focus();
                // 作成日時だけの新規ノートは日時の下から書き始める
                v.dispatch({ selection: { anchor: isBlankNote(v.state.doc.toString()) ? v.state.doc.length : (mod?.bodyStart(v) ?? 0) } });
              }
            });
          }
        }}
      />
      <LastEdit page={page} onClick={() => setShowHistory(true)} />
      {conflict && <ConflictPanel id={id} base={unsent.baseBody} mine={page.body} theirs={conflict.body} who={conflict.updatedBy} />}
      {copilot && mod && (
        <Suspense fallback={null}>
          <PagePanel
            key={`${copilot.kind}:${copilot.from}:${copilot.part}:${copilot.evm?.nth}:${copilot.evm?.basis}`}
            {...copilot}
            page={page}
            people={people()}
            glossary={glossary}
            render={(text, done) => mod.renderRead(text, { pages: () => state.pages.values(), navigate }, { done })}
            onApply={applyCopilot}
            onClose={() => setCopilot(null)}
          />
        </Suspense>
      )}
      {changes && (
        <div class="changes" role="status">
          <span>
            前に見た時から<b>{changes.count}か所</b>変わりました
            <span class="muted">
              {[changes.added && `追加・変更 ${changes.added}行`, changes.removed && `削除・変更前 ${changes.removed}行`].filter(Boolean).join("、")}
            </span>
          </span>
          <button
            onClick={() => {
              if (viewRef.current) mod?.showChange(viewRef.current, changes.at);
              setChanges({ ...changes, at: changes.at + 1 });
            }}
          >
            {changes.at ? "次の変更へ" : "変更を見る"}
          </button>
          <button
            class="icon"
            title="色を消す"
            aria-label="色を消す"
            onClick={() => {
              if (viewRef.current) mod?.clearChanges(viewRef.current);
              setChanges(null);
            }}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      )}
      {blank && (
        <div class="templates">
          <span class="muted">テンプレートから始める：</span>
          {tpls.map((t) => (
            <button key={t.id} onClick={() => applyTemplate(t)}>{templateName(t.title) || "無題"}</button>
          ))}
          {devTpls ? (
            devTpls.filter((d) => !isOwn(d.name)).map((d) => <button key={d.name} onClick={() => applyTemplate(d)}>{d.name}</button>)
          ) : (
            <>
              {FIRST_TEMPLATES.filter((name) => !isOwn(name)).map((name) => (
                <button key={name} onClick={() => void startDevTemplate(name)}>{name}</button>
              ))}
              {!makingTemplate && (
                <button onClick={startRecap}>Teamsの要約から議事録</button>
              )}
              <button class="is-more" onClick={() => void loadDevTemplates().then(setDevTpls)}>
                ほかのテンプレート…
              </button>
            </>
          )}
        </div>
      )}
      {dragging && <div class="drop-hint">ここに落とすと添付します（PDF・Excel・画像など、100MBまで）。.md は新しいページになります</div>}
      <div class={"panes" + (split ? " is-split" : "")}>
        {split && <div class="raw-host" ref={rawHost} />}
        <div class="editor-host" ref={host} />
      </div>
      {mod && <FormatBar view={() => (rawRef.current?.hasFocus ? rawRef.current : viewRef.current)} formats={mod.FORMATS} />}
      <Backlinks page={page} />
      {diagram && <DiagramView svg={diagram} onClose={() => setDiagram(null)} />}
      {image && !image.edit && <ImageView {...image} onClose={() => setImage(null)} onEdit={canDraw(image.src) ? () => setImage({ ...image, edit: true }) : undefined} />}
      {image?.edit && (
        <ImageEdit
          {...image}
          pageId={id}
          onClose={() => setImage(null)}
          onSave={(url) => {
            if (viewRef.current && mod) mod.replaceUrl(viewRef.current, image.src, url);
          }}
        />
      )}
      {slides && mod && <SlideView title={page.title} body={page.body} render={(text, done) => mod.renderRead(text, { pages: () => state.pages.values(), navigate: (path) => (setSlides(false), navigate(path)) }, { embeds: true, done })} onClose={() => setSlides(false)} />}
      {info && mod && (
        <PageInfo
          body={page.body}
          onClose={() => setInfo(false)}
          onSource={() => {
            setInfo(false);
            // 小窓が閉じて、フォーカスが戻った後に移す
            setTimeout(() => viewRef.current && mod.editOkfSource(viewRef.current));
          }}
          onSave={(rewrite) => {
            setInfo(false);
            const v = viewRef.current;
            if (v) mod.rewriteDoc(v, rewrite(v.state.doc.toString()));
          }}
        />
      )}
      {pdf && <PdfView {...pdf} onClose={() => setPdf(null)} />}
      {showFiles && <Attachments page={page} onClose={() => setShowFiles(false)} />}
      {showHistory && (
        <History
          current={page}
          onClose={() => setShowHistory(false)}
          onRestore={(title, body) => {
            setShowHistory(false);
            restoreFromHistory(id, title, body);
            if (viewRef.current && mod) mod.applyRemoteDoc(viewRef.current, body);
          }}
        />
      )}
    </article>
  );

  return (
    <div class={"page-layout" + (split ? " is-split" : hasEvm ? " is-wide" : "")}>
      {content}
      {headings.length >= 2 && (
        <Toc
          id={id}
          headings={headings}
          open={tocOpen}
          copied={copied}
          topLine={() => (viewRef.current && mod ? mod.topLine(viewRef.current) : 0)}
          onGo={(h) => {
            goHeading(h);
            setTocOpen(false);
          }}
          onCopy={(key, h) => void copyLink(key, h)}
          onMove={moveInToc}
        />
      )}
    </div>
  );
}
