import { Icon } from "./icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isImeKey } from "../lib/ime";
import { allWorkspaces } from "../lib/workspace";
import type { EditorView } from "@codemirror/view";
import type { SavedToggles } from "../editor/env";
// エディタ（CodeMirror）は別チャンク。起動と同時に読み始め、アプリの枠と一覧は待たずに描く
const editorP = import("../editor");
type EditorMod = Awaited<typeof editorP>;
let editorMod: EditorMod | null = null;
/** 最近開いたページの、取り消しの記録（この画面を閉じるまで） */
const undoStates = new Map<string, unknown>();
editorP.then(
  (m) => (editorMod = m),
  () => {}, // 失敗は PageView が画面に出す
);
import { exportPage } from "../lib/export";
import { currentAnchor, navigate, pageUrl, setAnchor, setScrollProbe, takeRestore, useAnchor } from "../lib/router";
import { onJump, takeJump } from "../lib/jump";
import { findHeading, headingsOf } from "../lib/headings";
import { copyText } from "../lib/copilot";
import {
  chooseVersion,
  checkTask,
  createPage,
  deletePage,
  editPage,
  editorsOf,
  loadToggles,
  pingEditing,
  pull,
  fileUrl,
  replaceInPage,
  restoreFromHistory,
  saveToggles,
  state,
  subscribePage,
  touchRecent,
  watchPresence,
  backlinksOf,
  mentionsOf,
  markNoticesRead,
  templates,
  fillTemplate,
  TEMPLATE_FOLDER,
  getTick,
  getWorkspaceTick,
  getReferenceTick,
  restorePage,
  pins,
  people,
  isWatched,
  setWatched,
  setViewing,
  takeSeen,
} from "../lib/store";
import { flashWorkspace, shrinkPageRow, stick } from "../lib/feel";
import { errorText } from "../lib/errorText";
import { toast } from "./toast";
import { useDone } from "./useDone";
import { isBlankNote, newNoteBody } from "../lib/newNote";
import { nextBody, nextTitle } from "../lib/nextPage";
import { parseTasks } from "../lib/tasks";
import { LastEdit } from "./LastEdit";
import { importNotes } from "./importNotes";
import { WorkspaceInput } from "./WorkspaceInput";
import { uploadFile } from "../lib/upload";
import { useStore } from "../lib/useStore";
import { History } from "./History";
import { Attachments } from "./Attachments";
import { PdfView } from "./PdfView";
import type { DevTemplate } from "../lib/devTemplates";
import { ImageView } from "./ImageView";
import { canDraw, ImageEdit } from "./ImageEdit";
import { ReadBar } from "./ReadBar";
import { SlideView } from "./SlideView";
import { glossaryOf } from "../lib/glossary";
import { readAsk } from "../lib/reads";
import { hasSteps, isRun, newRun } from "../lib/runs";
import { DiagramView } from "./DiagramView";
import { lightForNow } from "../lib/theme";
import { FormatBar } from "./FormatBar";
import { TeamsTalks } from "./TeamsTalks";
import { useDismiss } from "./useDismiss";
import { fitHeight, isMac, isTypingTarget, nameOf } from "./util";
import { lineDiff } from "../lib/merge";
import { copilotPrompts, copilotUrl, openPromptPage } from "./copilot";

const VOICE_KEY = isMac ? "⌘⇧Space" : "Ctrl+Shift+Space";

const AI_KEY = "light-notes-voice-ai"; // "1": AI の清書を有効にした / "0": 案内を見て断った（または閉じた）

/**
 * 音声入力の AI 清書（Chrome の端末内 AI）。モデルが入っていればそのまま使い、未導入なら1度だけ案内して、
 * 押されたらダウンロードする（ダウンロードはボタンを押した直後でないと始められない）。
 */
function voicePolisher(mod: EditorMod) {
  const choice = localStorage.getItem(AI_KEY);
  const p = mod.getPolisher(choice === "1");
  if (choice === null) {
    void mod.polishStatus().then((s) => {
      if (s !== "downloadable") return;
      localStorage.setItem(AI_KEY, "0");
      toast(
        "端末内の AI で、誤変換や句読点・改行を自動で整えられます（初回だけ数GBを PC に入れます。文字も音声も外に出ません）",
        {
          label: "有効にする",
          run: () => {
            localStorage.setItem(AI_KEY, "1");
            toast("AI を PC に入れています。終わると次の音声入力から自動で整えます");
            void mod.getPolisher(true).then((ok) => !ok && toast("この PC では AI を用意できませんでした"));
          },
        },
        12000,
      );
    });
  }
  return p;
}

export function PageView({ id }: { id: string }) {
  useStore();
  const page = state.pages.get(id);
  const host = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => fitHeight(titleRef.current), [page?.title]);
  const viewRef = useRef<EditorView | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [menu, setMenu] = useState(false);
  useDismiss(menu, () => setMenu(false), ".page-meta .menu-wrap");
  const article = useRef<HTMLElement>(null);
  const [missingChecked, setMissingChecked] = useState(false);
  const exists = !!page;
  const [pdf, setPdf] = useState<{ url: string; name: string } | null>(null);
  const [diagram, setDiagram] = useState<string | null>(null);
  const [image, setImage] = useState<{ url: string; alt: string; src: string; edit?: boolean } | null>(null);
  const [slides, setSlides] = useState(false);
  /** 読んだ確認の相手を選んでいる */
  const [asking, setAsking] = useState(false);
  /** 前に見た時からの変更。at は次に見せる場所の番号 */
  const [changes, setChanges] = useState<{ count: number; added: number; removed: number; at: number } | null>(null);
  const visible = useVisible();

  useEffect(() => {
    if (!exists) void pull().then(() => setMissingChecked(true));
  }, [exists]);

  const [mod, setMod] = useState<EditorMod | null>(editorMod);
  // エディタの部品を読み込めない時は、真っ白のままにせずエラーの画面（Crash）に任せる
  const [modError, setModError] = useState<unknown>(null);
  if (modError) throw modError;
  useEffect(() => {
    if (!mod) editorP.then(setMod, (e) => setModError(e));
  }, []);

  // 音声入力（端末内で認識できるときだけボタンを出す）
  const [voice, setVoice] = useState<import("../editor").VoiceStatus>("unavailable");
  const [listening, setListening] = useState(false);
  const stopVoice = useRef<((discard?: boolean) => void) | null>(null);
  useEffect(() => {
    if (mod) void mod.voiceStatus().then(setVoice);
  }, [mod]);
  const toggleVoice = () => {
    const v = viewRef.current;
    if (!mod || !v) return;
    if (stopVoice.current) return stopVoice.current();
    if (voice === "insecure") return toast("音声入力は https で開いたときだけ使えます（管理者向けの説明は README にあります）");
    if (voice === "downloadable") {
      toast("日本語の音声認識データを端末に入れています（初回だけ）…");
      void mod.installVoice().then(async (ok) => {
        const next = ok ? await mod.voiceStatus() : "downloadable";
        setVoice(next);
        toast(next === "available" ? "準備ができました。もう一度 🎤 を押すと話せます" : "認識データを入れられませんでした。しばらくしてからもう一度お試しください");
      });
      return;
    }
    v.focus();
    setListening(true);
    stopVoice.current = mod.startVoice(
      v,
      (err) => {
        stopVoice.current = null;
        setListening(false);
        if (err) toast(err);
      },
      voicePolisher(mod),
    );
  };
  // Ctrl/Cmd+Shift+Space で開始・停止、話している間は Esc でも止まる
  useEffect(() => {
    if (voice === "unavailable") return;
    const onKey = (e: KeyboardEvent) => {
      const start = (e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "Space";
      if (!start && !(e.key === "Escape" && stopVoice.current)) return;
      e.preventDefault();
      if (!e.repeat) toggleVoice();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!exists || !host.current || !mod) return;
    const { createEditor, applyRemoteDoc, loadToggleState } = mod;
    touchRecent(id);
    let toggles: SavedToggles = {};
    let lastTyped = 0;
    let lastPing = 0;
    const view = createEditor({
      parent: host.current,
      doc: state.pages.get(id)!.body,
      saved: undoStates.get(id),
      env: {
        pageId: id,
        pages: () => state.pages.values(),
        navigate,
        createPage: (title) => createPage({ title, body: newNoteBody(), folder: state.pages.get(id)?.folder }),
        upload: (file) =>
          uploadFile(file).catch((e) => {
            const why = errorText(e);
            toast(`「${file.name || "画像"}」を添付できませんでした。${why}`);
            throw new Error(why);
          }),
        replaceInPage: (from, to) => replaceInPage(id, from, to),
        fileUrl,
        people,
        openImage: (url, alt, src) => setImage({ url, alt, src }),
        me: () => state.me,
        glossary: () => glossaryOf(state.pages.values(), TEMPLATE_FOLDER),
        watchPage: subscribePage,
        openDiagram: setDiagram,
        openPdf: (url, name) => setPdf({ url, name }),
        title: () => state.pages.get(id)?.title ?? "",
        copilot: { prompts: copilotPrompts, url: copilotUrl, editPrompts: openPromptPage },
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
    const p = state.pages.get(id)!;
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
    return () => {
      stopVoice.current?.(true);
      stopVoice.current = null;
      setListening(false);
      mod.finishCell(view); // 書きかけの表のセルを捨てない
      setScrollProbe(null);
      unsub();
      unwatch();
      undoStates.delete(id);
      if (state.pages.has(id)) undoStates.set(id, mod.saveState(view));
      if (undoStates.size > 20) undoStates.delete(undoStates.keys().next().value!);
      view.destroy();
      viewRef.current = null;
    };
  }, [id, exists, mod]);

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

  /** 見出しへ移動。URL の # も合わせる（そのままアドレス欄からコピーしても見出しの位置で開ける） */
  const goHeading = (text: string, updateUrl = true) => {
    const v = viewRef.current;
    if (!v || !mod) return;
    const h = findHeading(v.state.doc.toString(), text);
    if (!h) return;
    mod.scrollToLine(v, h.line);
    if (updateUrl) setAnchor(id, h.text);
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
        const jump = viewRef.current && takeJump(id);
        if (jump) mod?.jumpTo(viewRef.current!, jump);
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

  // ページのどこにファイルを落としても添付できるように（エディタの外に落とすとブラウザがファイルを開いてしまうため）
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!hasFiles(e)) return;
      e.preventDefault();
      // エディタの上に落とした時はエディタ側で落とした位置に入れる
      if ((e.target as HTMLElement).closest?.(".cm-editor")) return;
      const v = viewRef.current;
      const files = [...(e.dataTransfer?.files ?? [])];
      if (v && mod && files.length) mod.insertFiles(v, files, v.state.doc.length);
    };
    // Markdown のファイルは、添付ではなくページにする（添付したい時は / の「画像・ファイル」から）
    const dropNotes = (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length || !files.every((f) => /\.(?:md|markdown)$/i.test(f.name))) return;
      if ((e.target as HTMLElement).closest?.(".sidebar")) return; // 落としたワークスペースに入れる（Sidebar）
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      setDragging(false);
      void importNotes(files, state.pages.get(id)?.folder ?? null);
    };
    addEventListener("dragenter", enter);
    addEventListener("dragleave", leave);
    addEventListener("dragover", over);
    // 左メニューに落とした時は、こちらまで届かない
    const done = () => {
      depth = 0;
      setDragging(false);
    };
    addEventListener("files-dropped", done);
    addEventListener("drop", dropNotes, true);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragenter", enter);
      removeEventListener("dragleave", leave);
      removeEventListener("dragover", over);
      removeEventListener("files-dropped", done);
      removeEventListener("drop", dropNotes, true);
      removeEventListener("drop", drop);
    };
  }, [id, mod]);

  const tick = getTick();
  const references = getReferenceTick(id);
  const backlinks = useMemo(() => backlinksOf(id), [id, references]);
  const mentions = useMemo(() => (page ? mentionsOf(page, new Set(backlinks.map((b) => b.page.id))) : []), [id, references, page?.title]);
  const glossary = useMemo(() => glossaryOf(state.pages.values(), TEMPLATE_FOLDER), [references]);
  useEffect(() => {
    if (viewRef.current) mod?.refreshTerms(viewRef.current);
  }, [glossary, mod]);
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
  const applyTemplate = (t: { title: string; body: string }) => {
    if (!page) return;
    const title = page.title.trim() || (makingTemplate ? t.title : fillTemplate(t.title, ""));
    const body = makingTemplate ? t.body : fillTemplate(t.body, title);
    editPage(id, { title, body });
    if (viewRef.current && mod) mod.applyRemoteDoc(viewRef.current, body);
    viewRef.current?.focus();
  };

  const folders = useMemo(() => allWorkspaces(state.pages.values()), [getWorkspaceTick()]);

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

  const conflict = state.outbox.get(id)?.conflict;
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
        <span class="spacer" />
        {editors.length > 0 && (
          <span class="presence" title="同時に編集すると、保存時に自動で統合します">
            <span class="presence-dot" />
            {editors.map((e) => nameOf(e.email)).join("、")}さんが編集中
          </span>
        )}
        {voice !== "unavailable" && (
          <button
            class={"icon" + (listening ? " is-rec" : "")}
            title={listening ? "音声入力を止める（Esc）" : `音声入力（${VOICE_KEY}）音声は端末の外に出しません`}
            aria-pressed={listening}
            onClick={toggleVoice}
          >
            <Icon name="mic" />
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
        <div class="menu-wrap">
          <button class="icon" title="メニュー" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Icon name="more" />
          </button>
          {menu && (
            <div class="menu">
              <button onClick={() => (setShowHistory(true), setMenu(false))}>履歴</button>
              {import.meta.env.VITE_DEMO !== "1" && <button onClick={() => (setShowFiles(true), setMenu(false))}>添付ファイル</button>}
              <button
                onClick={() => {
                  const on = !isWatched(id);
                  setWatched(id, on);
                  setMenu(false);
                  toast(on ? "このページが更新されたら 🔔 でお知らせします" : "このページの更新のお知らせを止めました");
                }}
              >
                {isWatched(id) ? "更新のお知らせを止める" : "このページを見守る"}
              </button>
              <button onClick={() => void copyLink("page").then((ok) => setTimeout(() => setMenu(false), ok ? 700 : 0))}>
                {copied === "page" ? (
                  <span class="did">
                    <Icon name="done" size={16} />
                    コピーしました
                  </span>
                ) : (
                  "リンクをコピー"
                )}
              </button>
              <button
                onClick={() => {
                  const copy = createPage({ title: `${page.title} のコピー`, body: page.body, folder: page.folder });
                  navigate(`/p/${copy.id}`);
                }}
              >
                このページを複製
              </button>
              <button
                title="題名と日時を今日に直し、見出し・参加者・リンクと、終わっていないやることだけを引き継ぎます"
                onClick={() => {
                  const next = createPage({ title: nextTitle(page.title, new Date(), new Date(page.createdAt)), body: nextBody(page.body), folder: page.folder });
                  const left = parseTasks(page.body);
                  navigate(`/p/${next.id}`);
                  // 前回のページは変えないので、そのままだと「やること」に同じものが2つ並ぶ
                  if (left.length) toast(`終わっていないやること${left.length}件を引き継ぎました`, { label: "前回の分は済みにする", run: () => left.forEach((t) => checkTask(id, t, true)) });
                  else toast("次回のページを作りました");
                }}
              >
                次回のページを作る
              </button>
              {hasSteps(page.body) && !isRun(page.body) && (
                <button
                  title="チェックを外した写しを作り、だれがいつチェックしたかを残します。このページは変わりません"
                  onClick={() => {
                    const run = createPage({ ...newRun(page, state.me), folder: page.folder });
                    navigate(`/p/${run.id}`);
                    toast("今回の作業記録を作りました。チェックを付けると、名前と時刻が残ります");
                  }}
                >
                  この手順を実行する
                </button>
              )}
              <button onClick={() => (setSlides(true), setMenu(false))}>発表する</button>
              <button onClick={() => (setAsking(true), setMenu(false))}>{readAsk(id) ? "読んだ確認を頼み直す" : "読んだ確認を頼む"}</button>
              <button
                onClick={() => {
                  setMenu(false);
                  if (viewRef.current) mod?.editOkf(viewRef.current);
                }}
              >
                ページ情報（OKF）
              </button>
              <button onClick={() => (setMenu(false), void print())}>印刷 / PDF に保存</button>
              <button onClick={() => (exportPage(page), setMenu(false))}>Markdownでダウンロード</button>
              <button
                class="danger"
                onClick={() => {
                  const title = page.title || "無題";
                  const saved = !!page.itemId;
                  shrinkPageRow(id);
                  const done = deletePage(id);
                  navigate("/", true);
                  // 認証が無く誰でも消せるので、消した直後に一手で戻せるようにする（30日間はゴミ箱からも戻せる）
                  toast(
                    `「${title}」をゴミ箱に移しました`,
                    saved
                      ? {
                          label: "元に戻す",
                          run: () =>
                            void done.then(async () => {
                              const back = await restorePage(page.itemId!);
                              if (back) navigate(`/p/${back}`);
                            }).catch((e) => toast(`元に戻せませんでした。${errorText(e)}`)),
                        }
                      : undefined,
                  );
                }}
              >
                ゴミ箱へ移動
              </button>
            </div>
          )}
        </div>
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
      <ReadBar id={id} asking={asking} onAsked={() => setAsking(false)} />
      {conflict && <ConflictPanel id={id} mine={page.body} theirs={conflict.body} who={conflict.updatedBy} />}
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
            devTpls.filter((d) => !tpls.some((t) => templateName(t.title) === d.name)).map((d) => <button key={d.name} onClick={() => applyTemplate(d)}>{d.name}</button>)
          ) : (
            <button class="is-more" onClick={() => void import("../lib/devTemplates").then((m) => setDevTpls(m.DEV_TEMPLATES))}>
              開発文書…
            </button>
          )}
        </div>
      )}
      {dragging && <div class="drop-hint">ここに落とすと添付します（PDF・Excel・画像など、100MBまで）。.md は新しいページになります</div>}
      <div class="editor-host" ref={host} />
      {mod && <FormatBar view={() => viewRef.current} formats={mod.FORMATS} />}
      {page && page.folder !== TEMPLATE_FOLDER && <TeamsTalks folder={page.folder} />}
      {(backlinks.length > 0 || mentions.length > 0) && (
        <aside class="backlinks">
          {backlinks.length > 0 && <h3>このページへのリンク（{backlinks.length}）</h3>}
          {backlinks.map(({ page: b, line }) => (
            <a key={b.id} class="backlink" href={`/p/${b.id}`} onClick={(e) => (e.preventDefault(), navigate(`/p/${b.id}`))}>
              <span class="backlink-title">
                {b.title || "無題"}
                {b.folder && <span class="pi-folder">{b.folder}</span>}
              </span>
              <span class="backlink-line">{line.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^[-*#>\s]+/, "").slice(0, 120)}</span>
            </a>
          ))}
          {mentions.length > 0 && (
            <details class="mentions">
              <summary>リンクはないが名前が出てくるページ（{mentions.length}）</summary>
              {mentions.map((m) => (
                <a key={m.id} href={`/p/${m.id}`} onClick={(e) => (e.preventDefault(), navigate(`/p/${m.id}`))}>
                  {m.title || "無題"}
                </a>
              ))}
            </details>
          )}
        </aside>
      )}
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
      {slides && mod && <SlideView title={page.title} body={page.body} render={(text, done) => mod.renderRead(text, { pages: () => state.pages.values(), fileUrl, navigate: (path) => (setSlides(false), navigate(path)) }, { embeds: true, done })} onClose={() => setSlides(false)} />}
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
    <div class="page-layout">
      {content}
      {headings.length >= 2 && (
        <nav id="page-toc" class={"toc" + (tocOpen ? " is-open" : "")} aria-label="目次">
          <div class="toc-head">目次</div>
          {headings.map((h, i) => (
            <div key={i} class={`toc-item lv${h.level}`}>
              <a
                href={pageUrl(id, h.text)}
                onClick={(e) => {
                  e.preventDefault();
                  goHeading(h.text);
                  setTocOpen(false);
                }}
              >
                {h.text}
              </a>
              <button class={"toc-copy" + (copied === `h${i}` ? " did" : "")} title="この見出しへのリンクをコピー（Teams やメールに貼るとこの位置で開きます）" onClick={() => void copyLink(`h${i}`, h.text)}>
                <Icon name={copied === `h${i}` ? "done" : "link"} size={14} />
              </button>
            </div>
          ))}
        </nav>
      )}
    </div>
  );
}

/** この画面（タブ）が表に出ているか */
function useVisible() {
  const [visible, set] = useState(document.visibilityState === "visible");
  useEffect(() => {
    const l = () => set(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", l);
    return () => document.removeEventListener("visibilitychange", l);
  }, []);
  return visible;
}

function ConflictPanel({ id, mine, theirs, who }: { id: string; mine: string; theirs: string; who: string }) {
  const diff = lineDiff(theirs, mine);
  return (
    <div class="conflict">
      <p>
        <b>{nameOf(who)}さん</b>の変更と同じ行がぶつかりました。どちらの版を残しますか？ 残さなかった方も履歴から戻せます。
      </p>
      <pre class="diff">
        {diff.map((d, i) => (
          <div key={i} class={`diff-${d.kind}`}>
            {d.kind === "add" ? "自分 + " : d.kind === "del" ? "相手 − " : "       "}
            {d.text}
          </div>
        ))}
      </pre>
      <div class="conflict-actions">
        <button class="primary" onClick={() => void chooseVersion(id, "mine")}>
          自分の版を使う
        </button>
        <button onClick={() => void chooseVersion(id, "theirs")}>{nameOf(who)}さんの版を使う</button>
      </div>
    </div>
  );
}
