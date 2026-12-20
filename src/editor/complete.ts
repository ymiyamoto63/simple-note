import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { editorEnv } from "./env";
import { fold, fuzzyScore } from "../lib/normalize";

type Item = { label: string; keys: string; detail?: string; insert: string | ((view: EditorView, from: number, to: number) => void); cursor?: number };

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// 「|」の位置にカーソルを置く
const ITEMS: Item[] = [
  { label: "見出し1", keys: "h1 heading midashi みだし 見出し", insert: "# |" },
  { label: "見出し2", keys: "h2 heading midashi みだし 見出し", insert: "## |" },
  { label: "見出し3", keys: "h3 heading midashi みだし 見出し", insert: "### |" },
  { label: "チェックリスト", keys: "todo task check ちぇっく チェック タスク", insert: "- [ ] |" },
  { label: "箇条書き", keys: "list bullet かじょう 箇条書き リスト", insert: "- |" },
  { label: "番号付きリスト", keys: "number ordered ばんごう 番号", insert: "1. |" },
  { label: "トグル", keys: "toggle details fold とぐる トグル 折りたたみ", insert: "toggle" as never },
  { label: "表", keys: "table hyou ひょう 表 テーブル", insert: "| 項目 | 内容 |\n| --- | --- |\n| | |" },
  { label: "コード", keys: "code codeblock こーど コード", insert: "```\n|\n```" },
  { label: "Mermaid 図", keys: "mermaid diagram chart ず 図 フローチャート", insert: "```mermaid\nflowchart LR\n  A[開始] --> B[|終了]\n```" },
  { label: "引用", keys: "quote いんよう 引用", insert: "> |" },
  { label: "区切り線", keys: "hr divider line くぎり 区切り", insert: "---\n|" },
  { label: "画像・ファイル", keys: "image file upload がぞう 画像 ふぁいる ファイル 添付", insert: "upload" as never },
  { label: "ページへのリンク", keys: "link page りんく リンク ページ", insert: "[[|" },
  { label: "今日の日付", keys: "date today ひづけ 日付 今日", insert: () => {} },
];

function applySnippet(view: EditorView, from: number, to: number, text: string) {
  const at = text.indexOf("|");
  const insert = at >= 0 && !text.startsWith("| ") ? text.slice(0, at) + text.slice(at + 1) : text;
  const cursor = at >= 0 && !text.startsWith("| ") ? from + at : from + insert.length;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: cursor } });
}

function applyItem(item: Item, view: EditorView, from: number, to: number) {
  if (item.label === "トグル") {
    // 選択中の行があれば、それを中身として包む
    const sel = view.state.selection.main;
    const doc = view.state.doc;
    const selected = !sel.empty ? doc.sliceString(sel.from, sel.to) : "";
    // </details> の後に空行がないと、続く Markdown が HTML ブロックに飲み込まれるので空行を足す
    const after = doc.sliceString(to, to + 2);
    const tail = after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    const insert = `<details>\n<summary></summary>\n\n${selected}\n\n</details>${tail}`;
    const summaryAt = from + "<details>\n<summary>".length;
    view.dispatch({ changes: [{ from, to, insert }, ...(selected ? [{ from: sel.from, to: sel.to, insert: "" }] : [])].sort((a, b) => a.from - b.from), selection: { anchor: summaryAt } });
    return;
  }
  if (item.label === "画像・ファイル") {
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
  if (item.label === "今日の日付") return applySnippet(view, from, to, today());
  if (item.label === "表") {
    const text = item.insert as string;
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + 2, head: from + 4 } });
    return;
  }
  applySnippet(view, from, to, item.insert as string);
}

/** / 挿入メニュー。行頭か空白の直後だけ（URL や「A/B」では出さない） */
export function slashSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/(?:^|[\s　])\/[^\s/]*$/);
  if (!m) return null;
  const slashAt = m.from + (m.text.startsWith("/") ? 0 : 1);
  const line = ctx.state.doc.lineAt(ctx.pos);
  // コードブロックの中では出さない
  const before = ctx.state.doc.sliceString(0, line.from);
  if ((before.match(/^```/gm) ?? []).length % 2 === 1) return null;
  const q = fold(ctx.state.doc.sliceString(slashAt + 1, ctx.pos));
  const items = ITEMS.map((it) => ({ it, s: q ? Math.max(fuzzyScore(q, fold(it.label)), fuzzyScore(q, fold(it.keys))) : 1 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
  if (!items.length) return null;
  return {
    from: slashAt,
    filter: false,
    options: items.map(
      ({ it }, i): Completion => ({
        label: it.label,
        boost: -i,
        apply: (view, _c, from, to) => applyItem(it, view, from, to),
      }),
    ),
  };
}

/** [[ ページリンク。本文には [タイトル](/p/ID) の通常リンクとして入れる */
export function wikiSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/\[\[[^\]\n]*$/);
  if (!m) return null;
  const env = ctx.state.facet(editorEnv);
  const raw = m.text.slice(2);
  const q = fold(raw);
  const scored: { title: string; id: string; s: number }[] = [];
  for (const p of env.pages()) {
    if (p.id === env.pageId) continue;
    const title = p.title || "無題";
    const s = fuzzyScore(q, fold(title));
    if (s > 0) scored.push({ title, id: p.id, s });
  }
  scored.sort((a, b) => b.s - a.s);
  const options: Completion[] = scored.slice(0, 30).map((x, i) => ({
    label: x.title,
    boost: -i,
    apply: (view, _c, from, to) => {
      const end = view.state.doc.sliceString(to, to + 2) === "]]" ? to + 2 : to;
      const insert = `[${x.title.replace(/[[\]]/g, "")}](/p/${x.id})`;
      view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length } });
    },
  }));
  if (raw.trim()) {
    options.push({
      label: `新規作成：${raw.trim()}`,
      boost: -1000,
      apply: (view, _c, from, to) => {
        const p = env.createPage(raw.trim());
        const end = view.state.doc.sliceString(to, to + 2) === "]]" ? to + 2 : to;
        const insert = `[${raw.trim()}](/p/${p.id})`;
        view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length } });
      },
    });
  }
  return { from: m.from, filter: false, options };
}

// ---------- 添付の挿入（貼り付け・ドロップ・/メニュー共通） ----------

export function insertFiles(view: EditorView, files: File[], pos: number) {
  const env = view.state.facet(editorEnv);
  let insertAt = pos;
  for (const file of files) {
    const isImage = file.type.startsWith("image/");
    const local = isImage ? URL.createObjectURL(file) : "";
    const name = (file.name || "image").replace(/[[\]]/g, "");
    // 画像は即座に blob URL で表示し、裏でアップロードしてから URL を差し替える
    const placeholder = isImage ? `![${name}](${local})` : `[アップロード中: ${name}](blob:${crypto.randomUUID()})`;
    const line = view.state.doc.lineAt(insertAt);
    const prefix = line.text.trim() && insertAt === line.to ? "\n" : "";
    const text = prefix + placeholder + "\n";
    view.dispatch({ changes: { from: insertAt, insert: text }, selection: { anchor: insertAt + text.length } });
    insertAt += text.length;
    void env
      .upload(file)
      .then(({ url, name: finalName }) => replaceText(view, placeholder, isImage ? `![${name}](${url})` : `[${finalName}](${url})`))
      .catch((err) => replaceText(view, placeholder, `<!-- アップロード失敗: ${name} (${String(err?.message ?? err)}) -->`))
      .finally(() => local && setTimeout(() => URL.revokeObjectURL(local), 10_000));
  }
}

function replaceText(view: EditorView, from: string, to: string) {
  const at = view.state.doc.toString().indexOf(from);
  if (at < 0) return;
  view.dispatch({ changes: { from: at, to: at + from.length, insert: to } });
}
