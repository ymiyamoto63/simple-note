import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateEffect } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, logException } from "@codemirror/view";
import { daysLeft, dueLabel, dueOf } from "../../shared/due";
import { listProgress } from "../../shared/tasks";
import { readCallout } from "../note/callout";
import { readItem } from "../note/listEdit";
import { envOf } from "./env";
import { footnoteText } from "./footnote";
import { okfRange } from "./okf";
import { CodeTools } from "./codeCopy";
import { hasWideLine } from "./codeView";
import { noWrap } from "./codeWrap";
import { hiddenLists } from "./doneList";
import { loadToggleState, setToggle } from "./toggles";
import { BulletWidget, CalloutWidget, CheckboxWidget, HangWidget, HrWidget, ImageWidget, ProgressWidget } from "./widgets";

/**
 * ライブプレビュー（行内）。カーソルがない行だけ記法を隠して描く（箇条書きの記号は、カーソルのある行でも隠す）。本文は常にただの Markdown。
 * 表示範囲だけを走査するので、長いページでも1打鍵あたりの処理は画面1枚分で済む。
 */

const redraw = StateEffect.define<null>();
/** ほかのページが消えた・戻った時に、リンクを描き直す */
export const refreshLinks = (view: EditorView) => view.dispatch({ effects: redraw.of(null) });

/** アプリの中のページへのリンクで、行き先がもう無い */
const isGone = (href: string, hasPage: (id: string) => boolean) => {
  const id = /^\/p\/([\w-]+)/.exec(href)?.[1];
  return !!id && !hasPage(id);
};
const GONE = "このページは削除されています";

const hide = Decoration.replace({});
const lineDeco = (cls: string) => Decoration.line({ class: cls });
const mark = (cls: string, attrs?: Record<string, string>) => Decoration.mark({ class: cls, attributes: attrs });

function activeLines(state: EditorState): Set<number> {
  const set = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let i = a; i <= b; i++) set.add(i);
  }
  return set;
}

function build(view: EditorView): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const active = view.hasFocus ? activeLines(state) : new Set<number>();
  const isActive = (pos: number) => active.has(doc.lineAt(pos).number);
  const cursorIn = (from: number, to: number) => view.hasFocus && state.selection.ranges.some((r) => r.head >= from && r.head <= to);
  const out: Range<Decoration>[] = [];
  /** 記号を隠す。改行をまたぐ範囲はプラグインからは置き換えられない（例外になる）ので、行ごとに分ける */
  const hideAcross = (from: number, to: number) => {
    for (let pos = from; pos < to; ) {
      const line = doc.lineAt(pos);
      const end = Math.min(line.to, to);
      if (end > pos) out.push(hide.range(pos, end));
      pos = line.to + 1;
    }
  };
  const tree = syntaxTree(state);
  const hasPage = (id: string) => envOf(state).hasPage(id);
  const calloutLines = new Set<number>();

  // 先頭のメタデータ（OKF）は YAML なので、Markdown としては飾らない
  const okf = okfRange(doc);
  const body = okf?.body ?? 0;
  if (okf) for (let n = 1; n <= doc.lineAt(okf.to).number; n++) out.push(lineDeco("cm-okf-line").range(doc.line(n).from));

  const first = doc.lineAt(body);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(first.text)) out.push(lineDeco("cm-note-stamp").range(first.from));

  /** 進み具合を数え終えた箇条書きの最後の行（同じ箇条書きを何度も数えない） */
  let counted = 0;
  let hidden: Set<number> | null = null;
  const progress = (pos: number) => {
    const line = doc.lineAt(pos).number;
    if (line <= counted) return;
    const p = listProgress((i) => doc.line(i + 1).text, doc.lines, line - 1);
    if (!p) return;
    counted = p.to + 1;
    if (p.total < 2 || (hidden ??= hiddenLists(state)).has(p.first)) return;
    const end = doc.line(p.first + 1).to;
    if (view.visibleRanges.some((r) => end >= r.from && end <= r.to)) {
      out.push(Decoration.widget({ widget: new ProgressWidget(p.done, p.total), side: 1 }).range(end));
    }
  };

  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        const n = node.node;
        if (node.to <= body && name !== "Document") return false;
        if (/^ATXHeading(\d)$/.test(name)) {
          const level = name.slice(-1);
          out.push(lineDeco(`cm-h cm-h${level}`).range(doc.lineAt(node.from).from));
          return;
        }
        if (name.startsWith("SetextHeading")) return;
        switch (name) {
          case "HeaderMark": {
            if (n.parent?.name.startsWith("ATXHeading") && !isActive(node.from)) {
              const line = doc.lineAt(node.from);
              const end = Math.min(line.to, node.to + 1);
              // 閉じ側の # は前の空白ごと隠す
              if (node.from > line.from + 1 && node.to === line.to) out.push(hide.range(Math.max(line.from, node.from - 1), node.to));
              else out.push(hide.range(node.from, end));
            }
            return;
          }
          case "Emphasis":
            out.push(mark("cm-em").range(node.from, node.to));
            return;
          case "StrongEmphasis":
            out.push(mark("cm-strong").range(node.from, node.to));
            return;
          case "Strikethrough":
            out.push(mark("cm-strike").range(node.from, node.to));
            return;
          case "Highlight":
            out.push(mark("cm-highlight").range(node.from, node.to));
            return;
          case "HighlightMark":
          case "EmphasisMark":
          case "StrikethroughMark":
            if (!isActive(node.from)) out.push(hide.range(node.from, node.to));
            else out.push(mark("cm-mark").range(node.from, node.to));
            return;
          case "InlineCode":
            out.push(mark("cm-inline-code").range(node.from, node.to));
            return;
          case "CodeMark":
            if (n.parent?.name === "InlineCode") {
              if (!isActive(node.from)) out.push(hide.range(node.from, node.to));
            }
            return;
          case "Link": {
            const [open, close] = n.getChildren("LinkMark");
            const url = n.getChild("URL");
            if (!open || !close) return;
            const textFrom = open.to;
            const textTo = close.from;
            const href = url ? doc.sliceString(url.from, url.to) : "";
            // 注意書きの [!NOTE] は、引用の所で描く
            if (!url && doc.sliceString(open.to, open.to + 1) === "!" && calloutLines.has(doc.lineAt(node.from).number)) return false;
            const gone = isGone(href, hasPage);
            const linked = mark(gone ? "cm-link is-gone" : "cm-link", { "data-href": href, ...(gone ? { title: GONE } : {}) });
            // リンクの付いた画像は、画像として見せる（文字の所だけをリンクにする）
            const images = n.getChildren("Image");
            let at = textFrom;
            for (const end of [...images, { from: textTo, to: textTo }]) {
              if (end.from > at) out.push(linked.range(at, end.from));
              at = end.to;
            }
            if (!isActive(node.from)) {
              out.push(hide.range(open.from, open.to));
              hideAcross(close.from, node.to);
            } else {
              out.push(mark("cm-mark").range(close.from, node.to));
            }
            return images.length > 0;
          }
          case "Autolink":
          case "URL": {
            if (n.parent?.name === "Link" || n.parent?.name === "Image") return;
            const href = doc.sliceString(node.from, node.to).replace(/^<|>$/g, "");
            out.push(mark("cm-link", { "data-href": href }).range(node.from, node.to));
            return false;
          }
          case "Image": {
            const url = n.getChild("URL");
            // 途中で改行した画像は1つの部品に置き換えられないので、書いたまま見せる
            if (!url || node.to > doc.lineAt(node.from).to) return false;
            const src = doc.sliceString(url.from, url.to);
            const [open, close] = n.getChildren("LinkMark");
            const alt = open && close ? doc.sliceString(open.to, close.from) : "";
            const link = n.parent?.name === "Link" ? n.parent.getChild("URL") : null;
            const widget = new ImageWidget(src, alt, node.from, link ? doc.sliceString(link.from, link.to) : "");
            if (!isActive(node.from)) out.push(Decoration.replace({ widget }).range(node.from, node.to));
            else out.push(Decoration.widget({ widget, side: 1 }).range(node.to));
            return false;
          }
          case "Blockquote": {
            for (let l = doc.lineAt(node.from).number; l <= doc.lineAt(node.to).number; l++) {
              out.push(lineDeco("cm-quote").range(doc.line(l).from));
            }
            const line = doc.lineAt(node.from);
            const lead = /^\s*>[ \t]?/.exec(line.text.slice(node.from - line.from))?.[0].length ?? 0;
            const at = node.from + lead;
            const c = lead ? readCallout(doc.sliceString(at, line.to)) : null;
            if (!c) return;
            calloutLines.add(line.number);
            for (let l = line.number; l <= doc.lineAt(node.to).number; l++) out.push(lineDeco(`cm-callout is-${c.type.toLowerCase()}`).range(doc.line(l).from));
            if (isActive(node.from)) out.push(mark("cm-mark").range(at, at + c.length));
            else out.push(Decoration.replace({ widget: new CalloutWidget(c.title ? "" : c.label) }).range(at, c.title ? line.to - c.title.length - (/\s*$/.exec(line.text)?.[0].length ?? 0) : at + c.length));
            if (c.title) out.push(mark("cm-callout-label").range(at + c.length, line.to));
            return;
          }
          case "QuoteMark":
            if (!isActive(node.from)) {
              const end = doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
              out.push(hide.range(node.from, end));
            }
            return;
          case "FootnoteRef":
          case "FootnoteMark": {
            const end = name === "FootnoteMark" ? node.to - 1 : node.to; // 中身の側は「:」も付いている
            const label = doc.sliceString(node.from + 2, end - 1);
            const text = name === "FootnoteRef" ? footnoteText(state, label) : "本文へ戻る";
            out.push(mark("cm-link cm-footnote", { "data-href": `^${label}`, title: text ?? "この脚注の中身がありません" }).range(node.from + 2, end - 1));
            if (isActive(node.from)) return;
            out.push(hide.range(node.from, node.from + 2), hide.range(end - 1, node.to));
            return;
          }
          case "Footnote":
            for (let l = doc.lineAt(node.from).number; l <= doc.lineAt(node.to).number; l++) out.push(lineDeco("cm-footnote-line").range(doc.line(l).from));
            return;
          case "ListItem": {
            // 項目の中で改行した続きの行を、1行目の文字の位置にそろえる
            const own = doc.lineAt(node.from);
            const item = readItem(own.text);
            if (!item) return;
            const box = n.getChild("Task");
            for (const part of [...n.getChildren("Paragraph"), ...(box ? [box] : [])]) {
              const last = doc.lineAt(Math.min(part.to, to)).number;
              for (let l = Math.max(own.number + 1, doc.lineAt(Math.max(part.from, from)).number); l <= last; l++) {
                const line = doc.line(l);
                const pad = line.text.length - line.text.trimStart().length;
                if (pad <= item.indent || pad === line.text.length) continue;
                if (item.num === null) out.push(lineDeco(box ? "cm-hang-task" : "cm-hang-bullet").range(line.from));
                out.push(Decoration.replace({ widget: new HangWidget(item.num === null ? "" : own.text.slice(item.indent, item.body)) }).range(line.from + item.indent, line.from + pad));
              }
            }
            return;
          }
          case "Task": {
            const marker = n.getChild("TaskMarker");
            if (!marker) return;
            progress(node.from);
            const checked = /x/i.test(doc.sliceString(marker.from, marker.to));
            // 後ろの空白も一緒に置き換え、間隔はチェックボックスの余白で取る（ぶら下げインデントの幅を一定にするため）
            const after = doc.sliceString(marker.to, marker.to + 1) === " " ? marker.to + 1 : marker.to;
            out.push(Decoration.replace({ widget: new CheckboxWidget(checked, marker.from) }).range(marker.from, after));
            // 「- [x] 」だけで中身が空の時は、線を引く文字が無い（空の範囲に飾りを付けると例外になる）
            if (checked && node.to > after) out.push(mark("cm-task-done").range(after, node.to));
            const due = dueOf(doc.sliceString(after, node.to));
            if (due) {
              const left = daysLeft(due.at);
              const cls = checked ? "" : left < 0 ? " is-over" : left <= 1 ? " is-soon" : "";
              out.push(mark(`cm-due${cls}`, { title: `期限 ${dueLabel(due.at)}` }).range(after + due.from, after + due.to));
            }
            return;
          }
          case "ListMark": {
            const item = n.parent;
            const isTask = !!item?.getChild("Task");
            const inBullet = item?.parent?.name === "BulletList";
            if (!isTask && !inBullet) return;
            const line = doc.lineAt(node.from);
            const end = Math.min(node.to + 1, line.to);
            // 書いている行も同じ形で描く。行に入るたびに形を変えると、文字の位置が動いて書きづらい
            // 記号を書いたまま見せるのは、カーソルが記号の中にある時だけ（記号を直せるように）。その時も文字の位置は動かさない
            const box = item?.getChild("Task")?.getChild("TaskMarker");
            const raw = cursorIn(line.from, (box ?? node).to);
            // 「-」だけの間は、まだ箇条書きと決まっていない（---・-5 など）
            if (raw && end === node.to) return;
            // 折り返した2行目以降を、記号の後ろの文字の位置にそろえる（ぶら下げインデント）。字下げした入れ子の行は記号の前の空白ぶんは揃えない
            out.push(lineDeco(isTask ? "cm-li cm-li-task" : "cm-li cm-li-bullet").range(line.from));
            if (raw) out.push(mark(isTask ? "cm-raw-task" : "cm-raw-bullet").range(node.from, end));
            else out.push((isTask ? hide : Decoration.replace({ widget: new BulletWidget() })).range(node.from, end));
            return;
          }
          case "HorizontalRule": {
            out.push(lineDeco("cm-hr").range(doc.lineAt(node.from).from));
            if (!isActive(node.from)) out.push(Decoration.replace({ widget: new HrWidget() }).range(node.from, node.to));
            return;
          }
          case "FencedCode": {
            const first = doc.lineAt(node.from).number;
            const last = doc.lineAt(node.to).number;
            let editing = false;
            for (let l = first; l <= last && !editing; l++) editing = active.has(l);
            // 編集中でなければ ``` と言語名を隠し、その行は細い余白にする
            const marks = editing ? [] : n.getChildren("CodeMark");
            const hidden = new Set<number>();
            for (const m of marks) {
              const line = doc.lineAt(m.from);
              hidden.add(line.number);
              out.push(hide.range(m.from, line.to));
            }
            for (let l = first; l <= last; l++) {
              const cls = l === first ? "cm-code cm-code-first" : l === last ? "cm-code cm-code-last" : "cm-code";
              out.push(lineDeco(hidden.has(l) ? `${cls} cm-code-fence` : cls).range(doc.line(l).from));
            }
            out.push(Decoration.widget({ widget: new CodeTools(node.from === doc.line(first).from && last - first > 1 && hasWideLine(doc, first + 1, last - 1), state.field(noWrap, false) ?? false), side: -1 }).range(node.from));
            return editing ? undefined : false;
          }
          case "CodeInfo":
            out.push(mark("cm-code-info").range(node.from, node.to));
            return;
        }
      },
    });
  }
  return Decoration.set(out, true);
}

/**
 * プラグインの中で例外が出ると、CodeMirror はページを開き直すまでそのプラグインを止め、本文全体が素の Markdown に戻ってしまう。
 * 想定外の書き方があっても、前の飾りのまま続けて次の変更で描き直す。
 */
function safeBuild(view: EditorView, fallback: () => DecorationSet): DecorationSet {
  try {
    return build(view);
  } catch (e) {
    logException(view.state, e, "ライブプレビュー");
    return fallback();
  }
}

export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = safeBuild(view, () => Decoration.none);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(redraw) || e.is(setToggle) || e.is(loadToggleState))) || u.startState.field(noWrap, false) !== u.state.field(noWrap, false) || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        const before = this.decorations;
        this.decorations = safeBuild(u.view, () => before.map(u.changes));
      }
    }
  },
  { decorations: (v) => v.decorations },
);
