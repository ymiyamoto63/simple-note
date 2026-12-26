import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap } from "@codemirror/view";
import { MermaidWidget } from "../features/diagrams/editor/mermaidWidget";
import { basisText, evmColumns } from "../features/evm/domain/evm";
import { judgedBelow } from "../features/evm/domain/judge";
import { recordColumns, recordedTable } from "../features/evm/domain/record";
import { splitRow } from "../features/tables/domain/table";
import { tableEditing } from "../features/tables/editor/tableEdit";
import { tableTab } from "../features/tables/editor/tableTab";
import { TableWidget } from "../features/tables/editor/tableWidget";
import { readEmbed } from "../note/section";
import { codeDeco, codeViewChanged } from "./codeView";
import { doneDeco } from "./doneList";
import { EmbedWidget } from "./embed";
import { findInBlocks, foundHere } from "./findInBlocks";
import { markClass, marksField, marksIn } from "./marks";
import { OkfWidget, okfRange } from "./okf";
import { cursorPlaced, EmptyBlock, findToggles, flipToggle, hideRaw, isOpen, loadToggleState, setToggle, type Toggle, toggleOpen, ToggleWidget } from "./toggles";

/**
 * 複数行にまたがる描画（トグル・表・Mermaid・差し込み）をまとめて並べる。ブロック置換は StateField から出す必要がある。
 * どれもカーソルが中に入ると生の Markdown に戻る。それぞれの描き方は toggles.ts と、各機能の editor/ にある。
 */

/** 工数管理表の基準日。表より上で、一番近い「基準日：」の行 */
function basisAbove(doc: Text, pos: number): string | null {
  for (let n = doc.lineAt(pos).number - 1; n > 0; n--) {
    const { text } = doc.line(n);
    const found = text.includes("基準日") ? basisText(text) : null;
    if (found) return found;
  }
  return null;
}

type Blocks = { deco: DecorationSet; atomic: DecorationSet; toggles: Toggle[] };

function compute(state: EditorState): Blocks {
  const doc = state.doc;
  const tree = ensureSyntaxTree(state, doc.length, 50) ?? syntaxTree(state);
  const placed = state.field(cursorPlaced);
  const inside = (from: number, to: number) => placed && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const out: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const toggles = findToggles(doc);
  const collapsed: [number, number][] = [];
  const isCollapsed = (pos: number) => collapsed.some(([a, b]) => pos >= a && pos <= b);

  let all: string[] | null = null;
  const lines = () => (all ??= doc.toString().split("\n"));

  const okf = okfRange(doc);
  const body = okf?.body ?? 0;
  if (okf && !inside(0, okf.to)) {
    const d = Decoration.replace({ widget: new OkfWidget(doc.sliceString(0, okf.to), okf.okf, markClass(marksIn(state, 0, okf.to))), block: true }).range(0, okf.to);
    out.push(d);
    atomic.push(d);
  }

  for (const t of toggles) {
    if (t.from < body) continue;
    if (t.depth > 2 || isCollapsed(t.from)) continue; // 3段目以降は生のHTMLのまま（深い階層を作らない）
    const open = isOpen(state, t);
    if (!open && !inside(t.from, t.to)) {
      collapsed.push([t.from, t.to]);
      const d = Decoration.replace({ widget: new ToggleWidget(t, false, marksIn(state, t.from, t.to)), block: true });
      out.push(d.range(t.from, t.to));
      atomic.push(d.range(t.from, t.to));
      continue;
    }
    if (!inside(t.from, t.headerTo)) out.push(Decoration.replace({ widget: new ToggleWidget(t, true), block: true }).range(t.from, t.headerTo));
    if (!inside(t.footerFrom, t.to)) out.push(Decoration.replace({ widget: new EmptyBlock(), block: true }).range(t.footerFrom, t.to));
    const firstBody = doc.lineAt(t.headerTo).number + 1;
    const lastBody = doc.lineAt(t.footerFrom).number - 1;
    for (let l = firstBody; l <= lastBody; l++) out.push(Decoration.line({ class: `cm-toggle-body depth-${t.depth}` }).range(doc.line(l).from));
  }

  const sameHeader = new Map<string, number>();
  const sameCode = new Map<string, number>();
  tree.iterate({
    from: body,
    enter: (node) => {
      if (node.name === "Table") {
        const heads = splitRow(doc.lineAt(node.from).text);
        const header = heads.join("|");
        const nth = sameHeader.get(header) ?? 0;
        sameHeader.set(header, nth + 1);
        const from = doc.lineAt(node.from).from;
        const to = doc.lineAt(node.to).to;
        if (isCollapsed(from)) return false;
        const isEvm = !!evmColumns(heads);
        if (!inside(from, to) || state.field(foundHere)) out.push(Decoration.replace({ widget: new TableWidget(doc.sliceString(from, to), from, to, marksIn(state, from, to), `${header}#${nth}`, isEvm ? basisAbove(doc, from) : null, isEvm ? judgedBelow(lines(), doc.lineAt(from).number - 1) : null, recordColumns(heads) ? recordedTable(doc.toString(), doc.lineAt(from).number - 1) : null), block: true }).range(from, to));
        return false;
      }
      if (node.name === "Paragraph" && node.node.parent?.name === "Document") {
        const embed = readEmbed(doc.sliceString(node.from, node.to));
        const { from, to } = doc.lineAt(node.from);
        if (embed && !isCollapsed(from) && !inside(from, to)) out.push(Decoration.replace({ widget: new EmbedWidget(embed), block: true }).range(from, to));
        return false;
      }
      if (node.name === "FencedCode") {
        const info = node.node.getChild("CodeInfo");
        if (!info || doc.sliceString(info.from, info.to).trim().toLowerCase() !== "mermaid") {
          const deco = codeDeco(state, node.node, sameCode, inside);
          if (!isCollapsed(node.from)) out.push(...deco);
          return false;
        }
        const from = doc.lineAt(node.from).from;
        const to = doc.lineAt(node.to).to;
        if (isCollapsed(from) || inside(from, to)) return false;
        const textNode = node.node.getChild("CodeText");
        const code = textNode ? doc.sliceString(textNode.from, textNode.to) : "";
        if (code.trim()) out.push(Decoration.replace({ widget: new MermaidWidget(code, from, marksIn(state, from, to)), block: true }).range(from, to));
        return false;
      }
    },
  });
  const done = doneDeco(state, inside, isCollapsed);
  out.push(...done);
  atomic.push(...done.filter((d) => d.to > d.from));
  return { deco: Decoration.set(out, true), atomic: Decoration.set(atomic, true), toggles };
}

export const blocksField = StateField.define<Blocks>({
  create: compute,
  update(v, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setToggle) || e.is(loadToggleState) || e.is(hideRaw)) || tr.startState.field(marksField) !== tr.state.field(marksField) || tr.startState.field(cursorPlaced) !== tr.state.field(cursorPlaced) || tr.startState.field(foundHere) !== tr.state.field(foundHere) || codeViewChanged(tr.startState, tr.state) || syntaxTree(tr.startState) !== syntaxTree(tr.state)) return compute(tr.state);
    return v;
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), EditorView.atomicRanges.of((view) => view.state.field(f).atomic)],
});

/** 行頭で Cmd+Enter: トグルの開閉 */
function toggleAtCursor(view: EditorView) {
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  const t = view.state.field(blocksField).toggles.find((x) => line.from >= x.from && line.to <= x.headerTo);
  if (!t) return false;
  flipToggle(view, t);
  return true;
}

export const blocks = [
  tableEditing,
  marksField,
  findInBlocks,
  toggleOpen,
  cursorPlaced,
  blocksField,
  keymap.of([
    { key: "Mod-Enter", run: toggleAtCursor },
    { key: "Tab", run: tableTab(1) },
    { key: "Shift-Tab", run: tableTab(-1) },
  ]),
];
