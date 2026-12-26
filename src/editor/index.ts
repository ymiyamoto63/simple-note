import { Compartment, EditorState, type StateEffect, Transaction, type Extension } from "@codemirror/state";
import { type Command, EditorView, type KeyBinding, ViewPlugin, keymap, drawSelection, placeholder, dropCursor } from "@codemirror/view";
import { defaultKeymap, history, historyField, historyKeymap, indentWithTab, isolateHistory, redo, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { HighlightStyle, syntaxHighlighting, foldGutter, foldKeymap, indentOnInput, bracketMatching } from "@codemirror/language";
import { type CompletionSource, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { closeSearchPanel, openSearchPanel, searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { finishCell } from "../features/tables/editor/tableEdit";
import { searchPanel } from "./searchPanel";
import { tags as t } from "@lezer/highlight";
import { editorEnv, type EditorEnv, envOf } from "./env";
import { smallestChange } from "./change";
import { copyHtml } from "./copyHtml";
import { lists } from "./lists";
import { selectionBar } from "./selectionBar";
import { footnoteSpot } from "./footnote";
import { moveLines } from "./moveLines";
import { linkPreview } from "./linkPreview";
import { livePreview, refreshLinks } from "./livePreview";
import { listHome } from "./listHome";
import { blocks } from "./blocks";
import { hideRaw, loadToggleState, revealEffects } from "./toggles";
import { openState, unfoldAt } from "./openState";
import { calloutSource, dueSource, linkSource, mentionSource, replaceText, slashKeys, slashSource, wikiSource } from "./complete";
import { pair, partner } from "./split";
import { marks, setHits, setSpots, spotStarts } from "./marks";
import { onFontSwap } from "../kit/font";
import { locate, type Jump } from "../note/find";
import { changedSpots } from "../note/merge";
import { openTab, type ScrollSpot, wantsTab } from "../kit/router";
import { codeLangSource, codeLanguages } from "./codeLang";
import { okfRange, okfSource } from "./okf";
import { diagramSource } from "../features/diagrams/editor/diagrams";
import { embedSource } from "./embed";
import { terms } from "../features/glossary/editor/terms";
import { pasteHandlers } from "./paste";
import { cjkMarkdown } from "./cjk";
import { fullwidthInput } from "./fullwidth";
import { japaneseWords } from "./words";
import { copilotMenu } from "../features/copilot/editor/copilotMenu";
import { FORMATS, formatting } from "./format";
import { getTheme, onThemeChange } from "../kit/theme";
import { isBlankNote } from "../note/newNote";
import { downloadUrl } from "../kit/downloadUrl";

const highlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, class: "tok-link" },
  { tag: t.url, class: "tok-url" },
  { tag: t.monospace, class: "tok-mono" },
  { tag: t.keyword, class: "tok-keyword" },
  { tag: [t.string, t.special(t.string)], class: "tok-string" },
  { tag: t.comment, class: "tok-comment" },
  { tag: [t.number, t.bool, t.atom], class: "tok-number" },
  { tag: [t.function(t.variableName), t.propertyName], class: "tok-fn" },
  { tag: [t.typeName, t.className], class: "tok-type" },
  { tag: t.processingInstruction, class: "tok-meta" },
  { tag: t.meta, class: "tok-meta" },
]);

/** クリックでリンクを開く（ページ内は遷移、外部は新しいタブ）。Ctrl/⌘ を押しながらか中ボタンなら、ページも新しいタブ */
const linkClicks = EditorView.domEventHandlers({
  mousedown(e, view) {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".cm-link");
    if (!el || e.button > 1) return false;
    const href = el.dataset.href ?? "";
    if (!href) return false;
    // 編集中の行のリンクは Cmd/Ctrl+クリックで開く。それ以外は普通のクリックで開く
    const pos = view.posAtDOM(el);
    const lineActive = view.hasFocus && view.state.selection.ranges.some((r) => view.state.doc.lineAt(r.head).number === view.state.doc.lineAt(pos).number);
    if (lineActive && !wantsTab(e)) return false;
    e.preventDefault();
    // 脚注の番号は中身へ、中身の番号は本文へ
    if (href.startsWith("^")) {
      const at = footnoteSpot(view.state, href.slice(1), pos);
      if (at !== null) showPos(view, at);
      return true;
    }
    const env = envOf(view.state);
    const pdf = /^\/f\/[^?#]+\.pdf$/i.test(href);
    // 画面の中で PDF を出せないブラウザ（Android など）では、今までどおりダウンロードになる
    if (pdf && navigator.pdfViewerEnabled) {
      if (wantsTab(e)) window.open(`${href}?view=1`, "_blank", "noopener");
      else env.openPdf(href, el.textContent?.trim() || "PDF");
    } else if (href.startsWith("/f/")) window.open(downloadUrl(href, el.textContent ?? ""), "_blank", "noopener"); // 添付（Excel など）
    else if (href.startsWith("/")) (wantsTab(e) ? openTab : env.navigate)(href);
    else window.open(href, "_blank", "noopener");
    return true;
  },
});

/** CodeMirror 標準の部品（検索パネル・括弧の強調など）の色も、画面の配色に合わせる */
const darkness = new Compartment();
const isDark = () => EditorView.darkTheme.of(getTheme() === "dark");
const followTheme = ViewPlugin.define((view) => ({
  destroy: onThemeChange(() => view.dispatch({ effects: darkness.reconfigure(isDark()) })),
}));

/**
 * フォントが後から届くと文字の幅が変わり、CodeMirror が自前で描いているカーソルと選択範囲がずれる。
 * 設定を入れ直すと、今の幅で描き直す（選択を動かさないので、開いている補完などは閉じない）
 */
const caret = new Compartment();
const followFont = ViewPlugin.define((view) => ({
  destroy: onFontSwap(() => view.dispatch({ effects: caret.reconfigure(drawSelection()) })),
}));

/** 左右に並べた時、触っていない側の候補の一覧が開かないようにする */
const whenFocused =
  (source: CompletionSource): CompletionSource =>
  (ctx) =>
    ctx.view && !ctx.view.hasFocus ? null : source(ctx);
const SOURCES = [okfSource, embedSource, slashSource, linkSource, calloutSource, wikiSource, mentionSource, dueSource, codeLangSource, diagramSource].map(whenFocused);

/** 書くための部品。preview は本文を整えて見せる部品、undoKeys は取り消しのキー */
function writing(opts: { env: EditorEnv; preview: Extension; undoKeys: readonly KeyBinding[]; onFocusTitle?: () => void }): Extension[] {
  return [
    editorEnv.of(opts.env),
    partner.of([]),
    darkness.of(isDark()),
    followTheme,
    followFont,
    caret.of(drawSelection()),
    dropCursor(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    highlightSelectionMatches(),
    searchPanel,
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage, extensions: cjkMarkdown, addKeymap: false, codeLanguages: codeLanguages(import.meta.env.VITE_DEMO === "1" ? [] : languages) }),
    syntaxHighlighting(highlight),
    opts.preview,
    autocompletion({ override: SOURCES, icons: false, closeOnBlur: true, defaultKeymap: true, optionClass: (c) => (c.type === "slash" ? "cm-slash-item" : "") }),
    slashKeys,
    fullwidthInput,
    japaneseWords,
    pasteHandlers,
    linkPreview,
    moveLines,
    copilotMenu,
    formatting,
    lists,
    selectionBar,
    // 画面の下に書式バーが出る端末では、カーソルの行がその裏に隠れないようにする
    matchMedia("(pointer: coarse)").matches ? EditorView.scrollMargins.of(() => ({ bottom: 56 })) : [],
    linkClicks,
    placeholder("書き始める…  / で挿入メニュー、[[ でページへのリンク"),
    keymap.of([
      ...closeBracketsKeymap,
      ...completionKeymap,
      ...foldKeymap,
      ...searchKeymap.filter((k) => k.key !== "Mod-Alt-g"), // 図の挿入（complete.ts）に使う
      ...opts.undoKeys,
      {
        key: "ArrowUp",
        run: (view) => {
          // 先頭行で ↑ ならタイトルへ
          if (view.state.selection.main.head === 0 || view.state.doc.lineAt(view.state.selection.main.head).number === 1) {
            if (opts.onFocusTitle) {
              opts.onFocusTitle();
              return true;
            }
          }
          return false;
        },
      },
      ...defaultKeymap.filter((k) => k.key !== "Mod-[" && k.key !== "Mod-]"), // 戻る・進む（App）に使う。字下げは Tab
      indentWithTab,
    ]),
  ];
}

/** 本文を整えて見せる部品。左右に並べた時の Markdown の側には入れない */
const preview: Extension = [
  foldGutter({
    markerDOM: (open) => {
      const s = document.createElement("span");
      s.className = "cm-fold-marker" + (open ? " is-open" : "");
      return s;
    },
  }),
  openState,
  livePreview,
  listHome,
  terms,
  marks,
  blocks,
  copyHtml,
];

export function createEditor(opts: { parent: HTMLElement; doc: string; env: EditorEnv; /** saveState で控えた、前に開いていた時の状態 */ saved?: unknown; onChange: (doc: string) => void; onFocusTitle?: () => void }) {
  const extensions: Extension[] = [
    history(),
    writing({ env: opts.env, preview, undoKeys: historyKeymap, onFocusTitle: opts.onFocusTitle }),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      if (u.transactions.every((tr) => tr.annotation(Transaction.remote))) return;
      opts.onChange(u.state.doc.toString());
    }),
  ];

  const view = new EditorView({
    parent: opts.parent,
    state: revive(opts.saved, extensions) ?? EditorState.create({ doc: opts.doc, extensions }),
  });
  // 閉じている間にほかの人が変えた分は、開いている時と同じように差し込む（取り消しの記録はずらして残る）
  applyRemoteDoc(view, opts.doc);
  view.dispatch({ effects: loadToggleState.of(opts.env.toggles.get()) });
  return view;
}

/**
 * 本文を記号のままの Markdown で見せるエディタを parent に作り、main とつなぐ。どちらに書いても、もう一方がすぐ変わる。
 * 保存と取り消しの記録は main だけが持つ。
 */
export function openSplit(main: EditorView, parent: HTMLElement, onFocusTitle?: () => void): { raw: EditorView; close: () => void } {
  const onMain = (run?: Command) => {
    const done = run?.(main) ?? false;
    main.dispatch({ effects: hideRaw.of(null) });
    raw.dispatch({ effects: EditorView.scrollIntoView(raw.state.selection.main) });
    return done;
  };
  const env: EditorEnv = { ...envOf(main.state), replaceInPage: (from, to) => replaceText(main, from, to) };
  const raw: EditorView = new EditorView({
    parent,
    state: EditorState.create({
      doc: main.state.doc,
      selection: main.state.selection,
      extensions: [
        writing({ env, preview: [], undoKeys: historyKeymap.map((k) => ({ ...k, run: () => onMain(k.run) })), onFocusTitle }),
        EditorView.contentAttributes.of({ "aria-label": "Markdown" }),
        // 右も同じ高さに合わせるので、下の端ぎりぎりでは書かせない
        EditorView.scrollMargins.of(() => ({ bottom: 48 })),
        // ブラウザのメニューから取り消した時
        EditorView.domEventHandlers({
          beforeinput(e) {
            const run = e.inputType === "historyUndo" ? undo : e.inputType === "historyRedo" ? redo : null;
            if (!run) return false;
            e.preventDefault();
            return onMain(run);
          },
        }),
      ],
    }),
  });
  const unpair = pair(main, raw);
  return {
    raw,
    close() {
      unpair();
      raw.destroy();
    },
  };
}

/** 閉じる前の本文と取り消しの記録。別のページから戻っても Ctrl+Z で戻せるように控える */
export const saveState = (view: EditorView): unknown => view.state.toJSON({ history: historyField });
function revive(saved: unknown, extensions: Extension[]) {
  try {
    return saved ? EditorState.fromJSON(saved, { extensions }, { history: historyField }) : null;
  } catch {
    return null;
  }
}
/** 読んでいる時（本文にカーソルが無い時）の Ctrl+Z・Ctrl+Y */
export const undoEdit = (view: EditorView, back: boolean) => (back ? undo : redo)(view);

/** 他の人の変更を、カーソルを保ったまま差し込む（前後の共通部分を除いた最小の置換） */
export function applyRemoteDoc(view: EditorView, next: string) {
  const cur = view.state.doc.toString();
  if (cur === next) return;
  view.dispatch({
    changes: smallestChange(cur, next),
    annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
  });
}

/** 自分の操作として本文を書き換える。Ctrl+Z の1回で元に戻る */
export function rewriteDoc(view: EditorView, next: string) {
  const cur = view.state.doc.toString();
  if (cur !== next) view.dispatch({ changes: smallestChange(cur, next), annotations: isolateHistory.of("full"), userEvent: "input" });
}

export { loadToggleState, refreshLinks, FORMATS };

/** 本文が始まる位置（先頭にメタデータがあればその下） */
export const bodyStart = (view: EditorView) => okfRange(view.state.doc)?.body ?? 0;

/** 読んでいる状態から書き始める。カーソルが画面の外なら、見えている一番上の行に置く */
export function startWriting(view: EditorView) {
  const { doc, selection } = view.state;
  const at = view.coordsAtPos(selection.main.head);
  if (selection.main.head === 0 || !at || at.top < 64 || at.bottom > innerHeight) {
    let line = doc.lineAt(view.lineBlockAtHeight(Math.max(0, 72 - view.documentTop)).from);
    // メタデータと、作成日時の行の前には書かせない
    const body = bodyStart(view);
    if (line.from < body) line = doc.lineAt(body);
    if (line.from === body && line.number < doc.lines && isBlankNote(line.text)) line = doc.line(line.number + 1);
    view.dispatch({ selection: { anchor: line.from } });
  }
  // contentDOM を直接フォーカスすると、上で決めたカーソルの位置が先頭に戻ることがある
  view.focus();
}

/** ページ内の検索を開く（本文にカーソルが無い時も） */
export const openFind = (view: EditorView) => openSearchPanel(view);
/** 検索から開いた時の印を消す */
export const clearHits = (view: EditorView) => view.dispatch({ effects: setHits.of([]) });

/** pos を隠しているトグルと、畳んだ見出しを開く */
const unhide = (view: EditorView, pos: number) => [...revealEffects(view.state, pos), ...unfoldAt(view.state, pos)];

/** 指定の行を画面の上の方に出す（目次・見出しへのリンク用）。カーソルは動かさない */
export function scrollToLine(view: EditorView, line: number) {
  const n = Math.min(Math.max(1, line), view.state.doc.lines);
  const pos = view.state.doc.line(n).from;
  view.dispatch({ effects: [...unhide(view, pos), EditorView.scrollIntoView(pos, { y: "start", yMargin: 96 })] });
}

/** 指定の位置を画面の中ほどに出す。閉じたトグルの中なら開く */
function showPos(view: EditorView, pos: number, effects: StateEffect<unknown>[] = []) {
  view.dispatch({ effects: [...effects, ...unhide(view, pos), EditorView.scrollIntoView(pos, { y: "center" })] });
}

/** 検索・やること・お知らせから開いた時に、その場所を出して光らせる。見つからなければ false */
export function jumpTo(view: EditorView, jump: Jump) {
  const at = locate(view.state.doc.toString(), jump);
  if (!at) return false;
  showPos(view, at.main.from, [setHits.of(at.hits)]);
  return true;
}

/** 前に見た時の本文と比べて、変わった場所に色を付ける。変わっていなければ null */
export function markChanges(view: EditorView, before: string) {
  const c = changedSpots(before, view.state.doc.toString());
  view.dispatch({ effects: setSpots.of(c.spots) });
  return c.spots.length ? { count: c.spots.length, added: c.added, removed: c.removed } : null;
}
export const clearChanges = (view: EditorView) => view.dispatch({ effects: setSpots.of([]) });
/** n 番目（0 始まり。最後まで行ったら先頭に戻る）の変わった場所を出す */
export function showChange(view: EditorView, n: number) {
  const starts = spotStarts(view.state);
  const at = starts[n % starts.length];
  if (at !== undefined) showPos(view, at);
}

/**
 * 印刷の前に、本文を紙に出す形にして描き終わるのを待つ（最大5秒）。戻り値を呼ぶと普段の描き方に戻る。
 * 普段は画面の近くしか描かない。CodeMirror も印刷が始まれば全体を描くが、そこからでは画像と図の読み込みが
 * 間に合わないので、同じ指示（viewState.printing）を先に立てておく。非公開の値なので、無くなっていたら何も起きない
 * （CodeMirror を更新したら e2e の「印刷」で確かめる）。
 */
export async function prepareForPrint(view: EditorView) {
  const { viewState } = view as unknown as { viewState?: { printing?: boolean } };
  const full = (on: boolean) => {
    if (viewState && "printing" in viewState) viewState.printing = on;
    view.requestMeasure();
  };
  finishCell(view);
  closeSearchPanel(view);
  view.contentDOM.blur(); // カーソルのある行の記号（# など）を隠す
  view.dispatch({ effects: [hideRaw.of(null), setHits.of([])] });
  full(true);
  const waiting = () => {
    const imgs = [...view.contentDOM.querySelectorAll("img")];
    for (const i of imgs) i.loading = "eager";
    return imgs.some((i) => !i.complete) || !!view.contentDOM.querySelector(".cm-mermaid.is-drawing");
  };
  const end = Date.now() + 5000;
  do await sleep(150);
  while (Date.now() < end && waiting());
  return () => full(false);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 画面の上の方に見えている行（目次の「今いる所」）。ページの一番下まで送ったら最後の行 */
export function topLine(view: EditorView): number {
  const { doc } = view.state;
  if (scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 2) return doc.lines;
  // 見出しへ移った時に出る位置（scrollToLine の yMargin）より少し下
  const y = 112 - view.documentTop;
  return y <= 0 ? 0 : doc.lineAt(view.lineBlockAtHeight(y).from).number;
}

// ---- 読んでいた位置 ----
/** 上に固定で出ている帯の高さ。本文の「画面の一番上」はこの下 */
const TOPBAR = 56;
export function scrollSpot(view: EditorView): ScrollSpot {
  const y = window.scrollY;
  const top = view.documentTop;
  if (top >= TOPBAR) return { y };
  const block = view.lineBlockAtHeight(TOPBAR - top);
  return { y, pos: block.from, dy: block.top + top };
}
export function restoreSpot(view: EditorView, s: ScrollSpot) {
  if (s.pos === undefined) return window.scrollTo(0, s.y);
  view.dispatch({ effects: EditorView.scrollIntoView(Math.min(s.pos, view.state.doc.length), { y: "start", yMargin: s.dy ?? TOPBAR }) });
}
export { finishCell } from "../features/tables/editor/tableEdit";
export { editOkfSource } from "./okf";
/** 図として描けるか（書き方の誤りを、入れる前に見つける） */
export { renderRead } from "./readView";
export { refreshTerms } from "../features/glossary/editor/terms";
export { refreshEvm } from "../features/tables/editor/tableWidget";
/** 本文の URL を差し替える（書き込みをした画像） */
export function replaceUrl(view: EditorView, from: string, to: string) {
  const text = view.state.doc.toString();
  const changes = [];
  for (let at = text.indexOf(`](${from}`); at >= 0; at = text.indexOf(`](${from}`, at + 1)) changes.push({ from: at + 2, to: at + 2 + from.length, insert: to });
  view.dispatch({ changes, userEvent: "input" });
  return changes.length;
}
export { insertFiles } from "./complete";
export { moveSection } from "./moveLines";
