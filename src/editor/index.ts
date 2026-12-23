import { Compartment, EditorState, Transaction, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, keymap, drawSelection, placeholder, dropCursor } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { HighlightStyle, syntaxHighlighting, foldGutter, foldKeymap, indentOnInput, bracketMatching } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { editorEnv, type EditorEnv } from "./env";
import { livePreview } from "./livePreview";
import { blocks, loadToggleState } from "./blocks";
import { slashKeys, slashSource, wikiSource } from "./complete";
import { codeLangSource, codeLanguages } from "./codeLang";
import { pasteHandlers } from "./paste";
import { copilotMenu } from "./copilotMenu";
import { isAttachment } from "./widgets";
import { voiceInput } from "./voice";
import { getTheme, onThemeChange } from "../lib/theme";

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

/** クリックでリンクを開く（ページ内は遷移、外部は新しいタブ） */
const linkClicks = EditorView.domEventHandlers({
  mousedown(e, view) {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".cm-link");
    if (!el || e.button !== 0) return false;
    const href = el.dataset.href ?? "";
    if (!href) return false;
    // 編集中の行のリンクは Cmd/Ctrl+クリックで開く。それ以外は普通のクリックで開く
    const pos = view.posAtDOM(el);
    const lineActive = view.hasFocus && view.state.selection.ranges.some((r) => view.state.doc.lineAt(r.head).number === view.state.doc.lineAt(pos).number);
    if (lineActive && !(e.metaKey || e.ctrlKey)) return false;
    e.preventDefault();
    const env = view.state.facet(editorEnv);
    if (href.startsWith("/f/")) window.open(href, "_blank", "noopener"); // 添付（PDF・Excel など）
    else if (href.startsWith("/")) env.navigate(href);
    else if (isAttachment(href)) {
      // 添付は認証付きで取ってから開く（ポップアップを止められないよう、先に窓を開けておく）
      const w = window.open("about:blank", "_blank");
      void env.fileUrl(href.replace(/^\.\//, "")).then((u) => (w ? (w.location.href = u) : window.open(u, "_blank")));
    } else window.open(href, "_blank", "noopener");
    return true;
  },
});

/** CodeMirror 標準の部品（検索パネル・括弧の強調など）の色も、画面の配色に合わせる */
const darkness = new Compartment();
const isDark = () => EditorView.darkTheme.of(getTheme() === "dark");
const followTheme = ViewPlugin.define((view) => ({
  destroy: onThemeChange(() => view.dispatch({ effects: darkness.reconfigure(isDark()) })),
}));

export function createEditor(opts: { parent: HTMLElement; doc: string; env: EditorEnv; onChange: (doc: string) => void; onFocusTitle?: () => void }) {
  const extensions: Extension[] = [
    editorEnv.of(opts.env),
    darkness.of(isDark()),
    followTheme,
    history(),
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage, codeLanguages: codeLanguages(import.meta.env.VITE_DEMO === "1" ? [] : languages) }),
    syntaxHighlighting(highlight),
    foldGutter({
      markerDOM: (open) => {
        const s = document.createElement("span");
        s.className = "cm-fold-marker" + (open ? " is-open" : "");
        return s;
      },
    }),
    livePreview,
    blocks,
    autocompletion({ override: [slashSource, wikiSource, codeLangSource], icons: false, closeOnBlur: true, defaultKeymap: true, optionClass: (c) => (c.type === "slash" ? "cm-slash-item" : "") }),
    slashKeys,
    pasteHandlers,
    copilotMenu,
    voiceInput,
    linkClicks,
    placeholder("書き始める…  / で挿入メニュー、[[ でページへのリンク"),
    keymap.of([
      ...closeBracketsKeymap,
      ...completionKeymap,
      ...foldKeymap,
      ...searchKeymap,
      ...historyKeymap,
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
      ...defaultKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      if (u.transactions.every((tr) => tr.annotation(Transaction.remote))) return;
      opts.onChange(u.state.doc.toString());
    }),
  ];

  const view = new EditorView({
    parent: opts.parent,
    state: EditorState.create({ doc: opts.doc, extensions }),
  });
  view.dispatch({ effects: loadToggleState.of(opts.env.toggles.get()) });
  return view;
}

/** 他の人の変更を、カーソルを保ったまま差し込む（前後の共通部分を除いた最小の置換） */
export function applyRemoteDoc(view: EditorView, next: string) {
  const cur = view.state.doc.toString();
  if (cur === next) return;
  let start = 0;
  const max = Math.min(cur.length, next.length);
  while (start < max && cur.charCodeAt(start) === next.charCodeAt(start)) start++;
  let endA = cur.length;
  let endB = next.length;
  while (endA > start && endB > start && cur.charCodeAt(endA - 1) === next.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  view.dispatch({
    changes: { from: start, to: endA, insert: next.slice(start, endB) },
    annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
  });
}

export { loadToggleState };

/** 指定の行を画面の上の方に出す（目次・見出しへのリンク用）。カーソルは動かさない */
export function scrollToLine(view: EditorView, line: number) {
  const n = Math.min(Math.max(1, line), view.state.doc.lines);
  view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(n).from, { y: "start", yMargin: 96 }) });
}
export { insertFiles } from "./complete";
export { voiceStatus, installVoice, startVoice, type VoiceStatus } from "./voice";
export { getPolisher, polishStatus } from "./voiceAuto";
