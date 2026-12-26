import { currentCompletions, selectedCompletionIndex, setSelectedCompletion, startCompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { dayKey } from "../note/calendar";
import { anchorOf } from "../note/links";
import { headingsOf } from "../note/headings";
import { type EditorEnv, envOf } from "./env";
import { editLinkAtCursor } from "./linkEdit";
import { diagramCode, findDiagrams, type Diagram } from "../features/diagrams/domain/diagrams";
import { editOkf } from "./okf";
import { openCell } from "../features/tables/editor/tableEdit";
import { CALLOUTS } from "../note/callout";
import { endsInFence } from "../../shared/fence";
import { fold, fuzzyScore, searchFold } from "../../shared/normalize";
import { evmTable } from "../features/evm/domain/evm";
import { scheduleTable } from "../features/schedule/domain/schedule";
import { dueChoices } from "../../shared/due";
import { mentionText } from "../../shared/people";
import { EMBED_LABEL } from "../note/section";
import { failedUpload, startUpload } from "../features/files/domain/uploads";

type Kind = "prefix" | "block" | "inline";
/** code は KeyboardEvent.code（配列に依らず同じキー）。表示は keyLabel */
type Item = { label: string; keys: string; code: string; keyLabel: string; kind: Kind; insert: string; cursor?: number };

const isMac = typeof navigator === "object" && /Mac|iPhone|iPad/.test(navigator.platform);

// ショートカットは全部「⌘⌥ / Ctrl+Alt + キー」。数字は Notion と同じ並び、残りは頭文字。
// Mac の ⌘⌥ D・M・H・I・J・C・U・L・B はOSやChromeに奪われるので使わない。
// 「|」の位置にカーソルを置く
export const ITEMS: Item[] = [
  { label: "見出し1", keys: "h1 heading midashi みだし 見出し", code: "Digit1", keyLabel: "1", kind: "prefix", insert: "# " },
  { label: "見出し2", keys: "h2 heading midashi みだし 見出し", code: "Digit2", keyLabel: "2", kind: "prefix", insert: "## " },
  { label: "見出し3", keys: "h3 heading midashi みだし 見出し", code: "Digit3", keyLabel: "3", kind: "prefix", insert: "### " },
  { label: "チェックリスト", keys: "todo task check ちぇっく チェック タスク", code: "Digit4", keyLabel: "4", kind: "prefix", insert: "- [ ] " },
  { label: "箇条書き", keys: "list bullet かじょう 箇条書き リスト", code: "Digit5", keyLabel: "5", kind: "prefix", insert: "- " },
  { label: "番号リスト", keys: "number ordered ばんごう 番号 番号付きリスト", code: "Digit6", keyLabel: "6", kind: "prefix", insert: "1. " },
  { label: "トグル", keys: "toggle details fold とぐる トグル 折りたたみ", code: "Digit7", keyLabel: "7", kind: "block", insert: "toggle" },
  { label: "コード", keys: "code codeblock こーど コード", code: "Digit8", keyLabel: "8", kind: "block", insert: "```|\n\n```" },
  { label: "ページリンク", keys: "link page りんく リンク ページ ページへのリンク", code: "Digit9", keyLabel: "9", kind: "inline", insert: "[[|" },
  { label: "表", keys: "table hyou ひょう 表 テーブル", code: "KeyT", keyLabel: "T", kind: "block", insert: "| 項目 | 内容 |\n| --- | --- |\n| | |" },
  { label: "図", keys: "mermaid diagram chart graph ず 図", code: "KeyG", keyLabel: "G", kind: "block", insert: "```mermaid\n|\n```" },
  { label: "引用", keys: "quote いんよう 引用", code: "KeyQ", keyLabel: "Q", kind: "prefix", insert: "> " },
  { label: "区切り線", keys: "hr divider line くぎり 区切り", code: "Minus", keyLabel: "-", kind: "block", insert: "---\n|" },
  { label: "画像・ファイル", keys: "image picture file upload がぞう 画像 ふぁいる ファイル 添付", code: "KeyP", keyLabel: "P", kind: "inline", insert: "upload" },
  { label: "期限", keys: "due deadline kigen shimekiri きげん しめきり 期限 締切 〆", code: "KeyE", keyLabel: "E", kind: "inline", insert: "〆" },
  { label: "今日の日付", keys: "date today ひづけ 日付 今日", code: "Semicolon", keyLabel: ";", kind: "inline", insert: "date" },
];

/** 予定表（WBS）にできる表。/ メニューには「/予定」「/wbs」のように打った時か、「ほかの項目…」を選んだ時だけ出す */
const SCHEDULE: Item = { label: "予定表", keys: "ほか wbs schedule milestone gantt よてい すけじゅーる 予定 工程表 スケジュール マイルストーン ガントチャート", code: "", keyLabel: "", kind: "block", insert: "schedule" };

/** 工数管理表。これも「/工数」「/evm」のように打った時だけ出す */
const EVM: Item = { label: "工数管理表", keys: "ほか evm こうすう 工数 工数管理 計画工数 実績工数 アーンドバリュー spi cpi", code: "", keyLabel: "", kind: "block", insert: "evm" };

/** 先頭のメタデータ（OKF）。めったに使わないので、これも「/okf」「/情報」のように打った時だけ出す */
const OKF: Item = { label: "ページ情報", keys: "ほか okf metadata meta yaml type status めたでーた じょうほう メタデータ 情報 ステータス 種類 フロントマター", code: "", keyLabel: "", kind: "block", insert: "okf" };

/** ほかのページの一部の差し込み。これも「/差し込み」「/embed」のように打った時だけ出す */
const EMBED: Item = { label: "差し込み", keys: "ほか embed include transclude さしこみ 差し込み 埋め込み うめこみ ほかのページ", code: "", keyLabel: "", kind: "block", insert: EMBED_LABEL };

/** 注意書き。これも「/注意」「/note」のように打った時だけ出す */
const CALLOUT: Item = { label: "注意書き", keys: "ほか callout note warning tip ちゅうい ほそく 注意 補足 警告 ヒント", code: "", keyLabel: "", kind: "block", insert: "> [!|]" };

/** メニューに出すショートカット表記（Mac は ⌘⌥1、他は Ctrl+Alt+1） */
const shortcutLabel = (it: Item) => (isMac ? `⌘⌥${it.keyLabel}` : `Ctrl+Alt+${it.keyLabel}`);

function applySnippet(view: EditorView, from: number, to: number, text: string) {
  const at = text.indexOf("|");
  const insert = at >= 0 ? text.slice(0, at) + text.slice(at + 1) : text;
  const cursor = at >= 0 ? from + at : from + insert.length;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: cursor } });
}

/** from〜to（/コマンドの文字列、なければ空）を置き換えて挿入する。wrap なら from〜to の行を中に包む（トグル・コード用） */
function applyItem(item: Item, view: EditorView, from: number, to: number, wrap = false) {
  const doc = view.state.doc;
  const selected = wrap ? doc.sliceString(from, to) : "";
  const changes = (insert: string) => ({ from, to, insert });
  const lead = (s: string) => from + s.length;
  if (item.insert === "toggle") {
    // </details> の後に空行がないと、続く Markdown が HTML ブロックに飲み込まれるので空行を足す
    const after = doc.sliceString(to, to + 2);
    const tail = after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    const insert = `<details>\n<summary></summary>\n\n${selected}\n\n</details>${tail}`;
    view.dispatch({ changes: changes(insert), selection: { anchor: lead("<details>\n<summary>") } });
    return;
  }
  if (item.label === "コード" && wrap) {
    view.dispatch({ changes: changes("```\n" + selected + "\n```"), selection: { anchor: lead("```") } });
    askCodeLang(view);
    return;
  }
  if (item.insert === "upload") {
    view.dispatch({ changes: { from, to, insert: "" } });
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => {
      if (input.files) insertFiles(view, [...input.files], view.state.selection.main.head);
    };
    input.click();
    return;
  }
  if (item === OKF) {
    view.dispatch({ changes: { from, to, insert: "" } });
    editOkf(view);
    return;
  }
  if (item.insert === "date") return applySnippet(view, from, to, dayKey(new Date()));
  if (item.label === "表" || item === SCHEDULE || item === EVM) {
    const text = item === SCHEDULE ? scheduleTable() : item === EVM ? evmTable() : item.insert;
    // 後に空行がないと、続きの文が表の行として読まれる。カーソルは表の外に置き、最初の見出しをその場で編集する
    const after = doc.sliceString(to, to + 2);
    const tail = after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    const end = from + text.length;
    view.dispatch({ changes: { from, to, insert: text + tail }, selection: { anchor: end + 2 } });
    const line = view.state.doc.lineAt(from).number;
    setTimeout(() => (item !== SCHEDULE && item !== EVM ? openCell(view, line, 0) : openCell(view, line + 3, 1))); // / メニューが閉じて、表が描かれてから
    return;
  }
  // 本文の最後に図を入れる時は、図の外に出られるよう下に1行足す（カーソルが中にある間は文字のまま）
  applySnippet(view, from, to, item.insert + (item.label === "図" && doc.length === to ? "\n" : ""));
  if (item.label === "コード" || item.label === "期限" || item.label === "図" || item === EMBED || item === CALLOUT) askCodeLang(view);
}

/** 図のひな形を入れる。/ メニューで「ER図」のように種類の名前を打った時に使う */
function applyDiagram(d: Diagram, view: EditorView, from: number, to: number) {
  const { text, cursor } = diagramCode(d);
  const open = "```mermaid\n";
  view.dispatch({ changes: { from, to, insert: `${open}${text}\n\`\`\`${view.state.doc.length === to ? "\n" : ""}` }, selection: { anchor: from + open.length + cursor } });
}

/** ``` の直後で言語、空の図の中で図の種類、〆 の直後で日付の候補を開く（/ メニューの確定処理が終わってから） */
const askCodeLang = (view: EditorView) => setTimeout(() => view.hasFocus && startCompletion(view));

const MARKER = /^(\s*)(#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )?/;
const sameMarker = (have: string, want: string) =>
  have === want || (/^- \[ \] $/.test(want) && /^[-*+] \[[ xX]\] $/.test(have)) || (/^\d/.test(want) && /^\d/.test(have)) || (want === "- " && /^[-*+] $/.test(have));

/** 選んだ行の頭を見出し・リストなどに変える。全部すでにその形なら外す */
export function setLinePrefix(view: EditorView, prefix: string) {
  const { state } = view;
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from).number;
  const last = state.doc.lineAt(sel.to).number;
  const lines = [];
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n);
    if (first !== last && !line.text.trim()) continue;
    const [, indent = "", marker = ""] = MARKER.exec(line.text) ?? [];
    lines.push({ line, indent, marker });
  }
  const off = lines.every((l) => sameMarker(l.marker, prefix));
  let num = 0;
  const changes = lines.map(({ line, indent, marker }) => {
    const want = off ? "" : /^\d/.test(prefix) ? `${++num}. ` : prefix;
    return { from: line.from + indent.length, to: line.from + indent.length + marker.length, insert: want };
  });
  const set = state.changes(changes);
  // 空の行で付けた時に、カーソルが記号の前に残らないようにする（続けて打つと「あ# 」になる）
  const selection = sel.empty ? { anchor: set.mapPos(sel.head, 1) } : undefined;
  view.dispatch({ changes: set, selection, scrollIntoView: true, userEvent: "input" });
}

/** ショートカットで実行。/ メニューと違い、置き換える文字はない */
export function runItem(item: Item, view: EditorView) {
  if (item.kind === "prefix") return setLinePrefix(view, item.insert);
  const sel = view.state.selection.main;
  if (item.kind === "inline") {
    // もうリンクの中なら、入れ子にせず、そのリンクを直す
    if (item.insert.startsWith("[[") && editLinkAtCursor(view)) return;
    // 選んだ文字は消さない。ページリンクなら表示名にし、ほかは後ろに入れる
    if (!sel.empty && item.insert.startsWith("[[")) return linkSelection(view);
    applyItem(item, view, sel.to, sel.to);
    if (item.insert.startsWith("[[")) startCompletion(view);
    return;
  }
  const doc = view.state.doc;
  const line = doc.lineAt(sel.head);
  // トグルとコードは選んだ行を中に包む
  if (!sel.empty && (item.insert === "toggle" || item.label === "コード")) {
    const a = doc.lineAt(sel.from);
    const b = doc.lineAt(sel.to);
    return applyItem(item, view, a.from, b.to, true);
  }
  // 空行ならそこへ、文字のある行なら次の行へ
  if (!line.text.trim()) return applyItem(item, view, line.from, line.to);
  view.dispatch({ changes: { from: line.to, insert: "\n" }, selection: { anchor: line.to + 1 } });
  applyItem(item, view, line.to + 1, line.to + 1);
}

const isSlashOpen = (view: EditorView) => {
  const first = currentCompletions(view.state)[0];
  return !!first && ITEMS.some((it) => it.label === first.label) && first.type === "slash";
};

/** ショートカット本体と、/ メニューを列に並べたときの ← → 移動 */
export const slashKeys = [
  EditorView.domEventHandlers({
    keydown(e, view) {
      if (e.isComposing || !e.altKey || e.shiftKey || !(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return false;
      const item = ITEMS.find((it) => it.code === e.code);
      if (!item) return false;
      e.preventDefault();
      runItem(item, view);
      return true;
    },
  }),
  Prec.highest(
    keymap.of(
      ([-1, 1] as const).map((dir) => ({
        key: dir < 0 ? "ArrowLeft" : "ArrowRight",
        run: (view: EditorView) => {
          if (!isSlashOpen(view)) return false;
          const ul = view.dom.querySelector<HTMLElement>(".cm-tooltip-autocomplete > ul");
          if (!ul || getComputedStyle(ul).display !== "grid") return false;
          const rows = getComputedStyle(ul).gridTemplateRows.split(" ").length;
          const i = selectedCompletionIndex(view.state) ?? 0;
          const next = i + dir * rows;
          if (next < 0 || next >= currentCompletions(view.state).length) return true;
          view.dispatch({ effects: setSelectedCompletion(next) });
          return true;
        },
      })),
    ),
  ),
];

/** / 挿入メニュー。行頭か空白の直後だけ（URL や「A/B」では出さない）。日本語入力のままの「／」「・」でも出す */
export function slashSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/(?:^|[\s　])[/／][^\s/／]*$|^[ \t]*・[ぁ-ゖ]*$/);
  if (!m) return null;
  const slashAt = m.from + m.text.search(/[/／・]/);
  const line = ctx.state.doc.lineAt(ctx.pos);
  // コードブロックの中では出さない
  if (endsInFence(ctx.state.doc.sliceString(0, line.from))) return null;
  const q = fold(ctx.state.doc.sliceString(slashAt + 1, ctx.pos));
  // 「・」は箇条書きの点として打つことの方が多い。続けて文を書く邪魔をしないよう、項目の読みと合う時だけ出す
  const dot = m.text.includes("・");
  if (dot && q && !(q.length > 1 && ITEMS.some((it) => fold(it.keys).split(" ").some((k) => k.startsWith(q))))) return null;
  const items = ITEMS.map((it) => ({ it, s: q ? Math.max(fuzzyScore(q, fold(it.label)), fuzzyScore(q, fold(it.keys))) : 1 }))
    .filter((x) => x.s > 0);
  if (dot && !q) items.sort((a, b) => Number(b.it.label === "箇条書き") - Number(a.it.label === "箇条書き"));
  // 図の種類は、何か打った時だけ混ぜる（/ だけの時は、全項目がスクロールなしで見える数に保つ）
  const kinds = q ? findDiagrams(q) : [];
  const extras = [
    { it: SCHEDULE, detail: "表" },
    { it: EVM, detail: "EVM" },
    { it: OKF, detail: "OKF" },
    { it: EMBED, detail: "ほかのページ" },
    { it: CALLOUT, detail: "引用" },
  ].map((x) => ({ ...x, s: q ? Math.max(fuzzyScore(q, fold(x.it.label)), fuzzyScore(q, fold(x.it.keys))) : 0 }));
  const found = [
    ...items.map(({ it, s }) => ({ s, label: it.label, detail: shortcutLabel(it), apply: (view: EditorView, from: number, to: number) => applyItem(it, view, from, to) })),
    ...extras.filter((x) => x.s > 0).map(({ it, detail, s }) => ({ s, label: it.label, detail, apply: (view: EditorView, from: number, to: number) => applyItem(it, view, from, to) })),
    ...kinds.map(({ d, s }) => ({ s, label: d.label, detail: "図", apply: (view: EditorView, from: number, to: number) => applyDiagram(d, view, from, to) })),
  ].sort((a, b) => b.s - a.s);
  // 名前を知らないと出せない物への入口。「/ほか」に置き換えて、候補を出し直す
  if (!q && !dot)
    found.push({
      s: 0,
      label: "ほかの項目…",
      detail: "予定表など",
      apply: (view, from, to) => {
        view.dispatch({ changes: { from, to, insert: "/ほか" }, selection: { anchor: from + 3 }, userEvent: "input.complete" });
        setTimeout(() => startCompletion(view));
      },
    });
  if (!found.length) return null;
  return {
    from: slashAt,
    filter: false,
    options: found.map(({ label, detail, apply }, i): Completion => ({ label, detail, type: "slash", boost: -i, apply: (view, _c, from, to) => apply(view, from, to) })),
  };
}

/** [[ ページリンク（日本語入力のままの「「 と ［［ でも出す）。本文には [タイトル](/p/ID) の通常リンクとして入れる */
/** 「[[ページ名#見出し」で、そのページの見出しへのリンク。ページ名を省くと今のページ */
function headingOptions(env: EditorEnv, raw: string): Completion[] {
  const at = Math.max(raw.lastIndexOf("#"), raw.lastIndexOf("＃"));
  if (at < 0) return [];
  const [name, q] = [searchFold(raw.slice(0, at).trim()), searchFold(raw.slice(at + 1).trim())];
  const pages = [...env.pages()]
    .filter((p) => (name ? true : p.id === env.pageId))
    .map((p) => ({ p, s: name ? fuzzyScore(name, searchFold(p.title || "無題")) : 1 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 5);
  const out: Completion[] = [];
  for (const { p } of pages) {
    const seen = new Set<string>();
    for (const h of headingsOf(p.body, 6)) {
      // 同じ見出しが2つある時は、開いた時に最初の方へ移る
      if (seen.has(h.text) || (q && !searchFold(h.text).includes(q))) continue;
      seen.add(h.text);
      const label = p.id === env.pageId ? h.text : `${p.title || "無題"} › ${h.text}`;
      const url = `/p/${p.id}#${anchorOf(h.text)}`;
      out.push({
        label,
        detail: p.folder ?? undefined,
        boost: 90 - out.length,
        apply: (view, _c, from, to) => {
          const end = /^(?:\]\]|］］|」」)$/.test(view.state.doc.sliceString(to, to + 2)) ? to + 2 : to;
          const insert = `[${label.replace(/[[\]]/g, "")}](${url})`;
          view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length } });
        },
      });
      if (out.length >= 30) return out;
    }
  }
  return out;
}

export function wikiSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/(?:\[\[|［［)[^\]］\n]*$|「「[^」\n]*$/);
  if (!m) return null;
  const env = envOf(ctx.state);
  const raw = m.text.slice(2);
  const q = searchFold(raw);
  const scored: { title: string; id: string; folder: string | null; s: number }[] = [];
  for (const p of env.pages()) {
    if (p.id === env.pageId) continue;
    const title = p.title || "無題";
    const s = fuzzyScore(q, searchFold(title));
    if (s > 0) scored.push({ title, id: p.id, folder: p.folder, s });
  }
  scored.sort((a, b) => b.s - a.s);
  const options: Completion[] = scored.slice(0, 30).map((x, i) => ({
    label: x.title,
    detail: x.folder ?? undefined,
    boost: -i,
    apply: (view, _c, from, to) => {
      const end = /^(?:\]\]|］］|」」)$/.test(view.state.doc.sliceString(to, to + 2)) ? to + 2 : to;
      const insert = `[${x.title.replace(/[[\]]/g, "")}](/p/${x.id})`;
      view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length } });
    },
  }));
  options.unshift(...headingOptions(env, raw));
  if (raw.trim()) {
    options.push({
      label: `新規作成：${raw.trim()}`,
      boost: -1000,
      apply: (view, _c, from, to) => {
        const p = env.createPage(raw.trim());
        const end = /^(?:\]\]|］］|」」)$/.test(view.state.doc.sliceString(to, to + 2)) ? to + 2 : to;
        const insert = `[${raw.trim()}](/p/${p.id})`;
        view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length } });
      },
    });
  }
  return { from: m.from, filter: false, options };
}

/** 選んだ文字をリンクにする。行き先は、続けてページ名を打って選ぶか、URL を貼る */
export function linkSelection(view: EditorView) {
  const { state } = view;
  const { from, to } = state.selection.main;
  const text = state.sliceDoc(from, to);
  const label = text.trim();
  if (!label || label.includes("\n")) return;
  const at = from + text.indexOf(label);
  const insert = `[${label.replace(/[[\]]/g, "")}]()`;
  view.dispatch({ changes: { from: at, to: at + label.length, insert }, selection: { anchor: at + insert.length - 1 }, scrollIntoView: true, userEvent: "input" });
  view.focus();
  askCodeLang(view);
}

/** [表示名]( の後ろで、行き先のページの候補。URL や見出しの # を書いている時は出さない */
export function linkSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/!?\[[^[\]\n]*\]\([^()\n]*$/);
  if (!m || m.text.startsWith("!")) return null;
  const cut = m.text.indexOf("](") + 2;
  const raw = m.text.slice(cut);
  if (/^(?:h|ht|htt|https?|www)$|[:/#.]/i.test(raw)) return null;
  const env = envOf(ctx.state);
  const label = searchFold(m.text.slice(1, cut - 2));
  const q = searchFold(raw);
  const options = [...env.pages()]
    .filter((p) => p.id !== env.pageId)
    .map((p) => ({ p, s: fuzzyScore(q || label, searchFold(p.title || "無題")) }))
    .filter((x) => !q || x.s > 0)
    .sort((a, b) => b.s - a.s || b.p.updatedAt - a.p.updatedAt)
    .slice(0, 20)
    .map(({ p }, i): Completion => ({
      label: p.title || "無題",
      detail: p.folder ?? undefined,
      boost: -i,
      apply: (view, _c, from, to) => {
        const insert = `/p/${p.id}`;
        const closed = view.state.sliceDoc(to, to + 1) === ")";
        view.dispatch({ changes: { from, to, insert: closed ? insert : `${insert})` }, selection: { anchor: from + insert.length + 1 }, userEvent: "input.complete" });
      },
    }));
  return options.length ? { from: m.from + cut, filter: false, options } : null;
}

/** 引用の先頭の [! で、注意書きの種類 */
export function calloutSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/^>\s*\[!\w*$/);
  if (!m) return null;
  const q = m.text.slice(m.text.indexOf("!") + 1).toUpperCase();
  const options = CALLOUTS.filter((c) => c.type.startsWith(q)).map((c, i): Completion => ({
    label: c.label,
    detail: c.type,
    boost: -i,
    apply: (view, _c, from, to) => {
      const end = view.state.sliceDoc(to, to + 1) === "]" ? to + 1 : to;
      const line = view.state.doc.lineAt(to);
      const next = line.number < view.state.doc.lines && view.state.doc.line(line.number + 1).text.startsWith(">");
      const insert = `[!${c.type}]${next ? "" : "\n> "}`;
      view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length }, userEvent: "input.complete" });
    },
  }));
  return options.length ? { from: ctx.pos - q.length - 2, filter: false, options } : null;
}

/** @ で人の名前。行頭・空白・日本語の後ろで出し、メールアドレスの途中では出さない */
export function mentionSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/[@＠][^\s@＠、。（）()]*$/);
  if (!m || /[A-Za-z0-9._-]/.test(ctx.state.doc.sliceString(m.from - 1, m.from))) return null;
  const q = searchFold(m.text.slice(1));
  const options = envOf(ctx.state)
    .people()
    .map((name) => ({ name, s: fuzzyScore(q, searchFold(name).replace(/\s+/g, "")) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 20)
    .map(({ name }, i): Completion => ({ label: name, boost: -i, apply: `${mentionText(name)} ` }));
  return options.length ? { from: m.from, filter: false, options } : null;
}

/** 〆 の後ろで日付の候補。候補に無い日はそのまま 12/25 のように打つ */
export function dueSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/〆[^\s〆\d０-９]*$/);
  if (!m) return null;
  const q = fold(m.text.slice(1));
  const options = dueChoices()
    .filter((c) => !q || fold(c.keys).includes(q))
    .map(({ label, at, note }, i): Completion => {
      const date = `${at.getMonth() + 1}/${at.getDate()}`;
      return { label, detail: `${date}（${"日月火水木金土"[at.getDay()]}）${note ? ` ${note}` : ""}`, boost: -i, apply: `〆${date} ` };
    });
  return options.length ? { from: m.from, filter: false, options } : null;
}

// ---------- 添付の挿入（貼り付け・ドロップ・/メニュー共通） ----------

/** アップロードを始める前の用意。text を本文に入れてから send を呼ぶ */
export function pendingUpload(file: File, label = file.name || "image") {
  const isImage = file.type.startsWith("image/");
  const local = isImage ? URL.createObjectURL(file) : `blob:${crypto.randomUUID()}`;
  const name = label.replace(/[[\]]/g, "");
  // 画像は即座に blob URL で表示し、裏でアップロードしてから URL を差し替える
  const text = isImage ? `![${name}](${local})` : `[アップロード中: ${name}](${local})`;
  const done = startUpload(local);
  const send = (view: EditorView) =>
    void envOf(view.state)
      .upload(file)
      .then(({ url, name: finalName }) => replaceText(view, text, isImage ? `![${name}](${url})` : `[${finalName}](${url})`))
      .catch((err) => replaceText(view, text, failedUpload(name, String(err?.message ?? err))))
      .finally(() => {
        done();
        if (isImage) setTimeout(() => URL.revokeObjectURL(local), 10_000);
      });
  return { local, text, send };
}

export function insertFiles(view: EditorView, files: File[], pos: number) {
  let insertAt = pos;
  for (const file of files) {
    const upload = pendingUpload(file);
    const line = view.state.doc.lineAt(insertAt);
    const prefix = line.text.trim() && insertAt === line.to ? "\n" : "";
    const text = prefix + upload.text + "\n";
    view.dispatch({ changes: { from: insertAt, insert: text }, selection: { anchor: insertAt + text.length } });
    insertAt += text.length;
    upload.send(view);
  }
}

export function replaceText(view: EditorView, from: string, to: string) {
  // 別のページへ移った後は、閉じたエディタに書いても保存されない
  if (!view.dom.isConnected) return envOf(view.state).replaceInPage(from, to);
  const at = view.state.doc.toString().indexOf(from);
  if (at < 0) return;
  view.dispatch({ changes: { from: at, to: at + from.length, insert: to } });
}
