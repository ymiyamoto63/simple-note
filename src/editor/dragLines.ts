import { EditorSelection, type Text } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { finishCell } from "../features/tables/editor/tableEdit";
import { type Block, blockAt, blocksOf, type Edit, moveBlock, type Spot, spotsFor } from "../note/moveBlock";
import { headingsOf } from "../note/headings";
import { lineChanges, linesOf } from "./change";
import { moveSection } from "./moveLines";
import { okfRange } from "./okf";

/**
 * 行の左に出るつまみをドラッグして、行・段落・箇条書き・表などを動かす。見出しは節の中身ごと。
 * 指で使う端末では、画面を送る操作と取り合うので出さない（Alt+↑↓ と同じ決まりで動く）
 */
type Target = Spot & { y: number };

const cache = new WeakMap<Text, Block[]>();
function blocksIn(doc: Text) {
  let b = cache.get(doc);
  if (!b) {
    const body = okfRange(doc)?.body ?? 0;
    const start = body ? doc.lineAt(Math.min(body, doc.length)).number - 1 : 0;
    cache.set(doc, (b = blocksOf(doc.toString().split("\n"), start)));
  }
  return b;
}

/** 行の範囲の書き換えを、文字の位置に直す */
function toChange(doc: Text, e: Edit) {
  const text = e.lines.map((l) => `${l}\n`).join("");
  if (e.to < doc.lines) return { from: doc.line(e.from + 1).from, to: doc.line(e.to + 1).from, insert: text };
  // 本文の終わりには改行が無いので、前の改行から数える
  const from = e.from > 0 ? doc.line(e.from).to : 0;
  return { from, to: doc.length, insert: e.lines.length ? (e.from > 0 ? "\n" : "") + e.lines.join("\n") : "" };
}

function drop(view: EditorView, b: Block, before: number, indent: number) {
  if (b.kind === "heading") return void moveSection(view, b.from + 1, before + 1);
  const { state } = view;
  const { doc } = state;
  const lines = linesOf(state);
  const m = moveBlock(lines, blocksIn(doc), b, before, indent);
  if (!m) return;
  const changes = state.changes(m.edits.map((e) => toChange(doc, e)));
  const made = changes.apply(doc);
  // カーソルが動かした物の中にあれば、一緒に動く
  const { main } = state.selection;
  const [from, to] = [doc.line(b.from + 1).from, doc.line(b.to + 1).to];
  const by = made.line(m.at + 1).from - from;
  const selection = main.from >= from && main.to <= to ? EditorSelection.single(Math.min(made.length, main.anchor + by), Math.min(made.length, main.head + by)) : undefined;
  view.dispatch({ changes, selection, userEvent: "move.drop" }, { changes: lineChanges(made.toString().split("\n"), m.next), sequential: true });
}

const dragger = ViewPlugin.define((view: EditorView) => {
  const el = (cls: string) => {
    const d = document.createElement("div");
    d.className = cls;
    return d;
  };
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className = "cm-drag-handle";
  handle.tabIndex = -1; // キーでは Alt+↑↓
  handle.title = "ドラッグで動かす";
  handle.setAttribute("aria-label", "ドラッグで動かす");
  handle.hidden = true;
  view.dom.append(handle);

  let over: Block | null = null;
  let stop: (() => void) | null = null;
  const hide = () => {
    handle.hidden = true;
    over = null;
  };
  /** 本文の座標（lineBlock の top）を、枠の中の位置に直す */
  const offset = () => view.documentTop - view.dom.getBoundingClientRect().top;

  const onMove = (e: MouseEvent) => {
    if (stop || e.buttons || view.state.readOnly || (e.target instanceof Node && handle.contains(e.target))) return;
    const y = e.clientY - view.documentTop;
    if (y < 0 || y > view.contentHeight) return hide();
    const { doc } = view.state;
    const line = view.lineBlockAtHeight(y);
    const b = blockAt(blocksIn(doc), doc.lineAt(line.from).number - 1);
    if (!b || b.kind === "stamp") return hide();
    if (b === over && !handle.hidden) return;
    over = b;
    // 何行かにわたる物は、1行目の横に出す
    const top = view.lineBlockAt(doc.line(b.from + 1).from);
    const at = view.coordsAtPos(doc.line(b.from + 1).from, 1);
    const middle = at && at.bottom - at.top < 60 ? (at.top + at.bottom) / 2 - view.documentTop : top.top + 16;
    handle.hidden = false;
    handle.style.top = `${offset() + middle - 12}px`;
    // 左に余白が無い時は、見出しの ▸ と重なっても、はみ出さない所まで
    const room = view.dom.getBoundingClientRect().left - (view.dom.closest(".main-wrap")?.getBoundingClientRect().left ?? 0);
    handle.style.left = `${Math.max(-14, 2 - room)}px`;
  };

  /** 見えている、落とせる場所 */
  const targets = (b: Block): Target[] => {
    const { doc } = view.state;
    const all = blocksIn(doc);
    let spots: Spot[];
    if (b.kind === "heading") {
      const heads = headingsOf(doc.toString(), 6);
      const own = heads.find((h) => h.line === b.from + 1);
      if (!own) return [];
      spots = [...heads.filter((h) => h.level <= own.level).map((h) => h.line - 1), doc.lines].map((before) => ({ before, indents: [] }));
    } else spots = spotsFor(all, b);
    return spots.flatMap((s) => {
      let above = Math.min(s.before, doc.lines) - 1;
      while (above > 0 && !doc.line(above + 1).text.trim()) above--;
      const upper = above >= 0 ? view.lineBlockAt(doc.line(above + 1).from).bottom : 0;
      if (s.before >= doc.lines) return [{ ...s, y: upper }];
      const from = doc.line(s.before + 1).from;
      const lower = view.lineBlockAt(from);
      // 閉じたトグルや、畳んだ見出しの中
      if (lower.from < from) return [];
      return [{ ...s, y: (Math.min(upper, lower.top) + lower.top) / 2 }];
    });
  };

  const start = (e: PointerEvent) => {
    if (e.button !== 0 || !over || stop) return;
    e.preventDefault();
    const { from } = over;
    finishCell(view); // 書きかけの表のセルを捨てない
    const { doc } = view.state;
    const b = blockAt(blocksIn(doc), from);
    if (b?.from !== from) return;
    const area = el("cm-drag-area");
    const bar = el("cm-drag-line");
    const end = b.kind === "heading" ? endOfSection(doc, b.from) : b.to;
    let point = { x: e.clientX, y: e.clientY };
    const began = point;
    let moving = false;
    let to: { before: number; indent: number } | null = null;
    let timer = 0;

    const draw = () => {
      const base = offset();
      const box = view.dom.getBoundingClientRect();
      const left = view.contentDOM.getBoundingClientRect().left - box.left;
      const [a, z] = [view.lineBlockAt(doc.line(b.from + 1).from), view.lineBlockAt(doc.line(end + 1).from)];
      area.style.cssText = `top:${base + a.top}px;height:${z.bottom - a.top}px;left:${left - 4}px;right:-4px`;
      const y = point.y - view.documentTop;
      const near = targets(b).reduce<Target | null>((best, t) => (!best || Math.abs(t.y - y) < Math.abs(best.y - y) ? t : best), null);
      bar.hidden = !near;
      if (!near) return void (to = null);
      // 箇条書きは、右へ寄せると、前の項目と同じ深さに置ける
      let indent = near.indents[0]?.indent ?? 0;
      let x = left;
      for (const o of near.indents) {
        const at = o.like < doc.lines ? view.coordsAtPos(Math.min(doc.length, doc.line(o.like + 1).from + o.indent), 1) : null;
        const spot = at ? at.left - box.left : left;
        if (o === near.indents[0] || point.x - box.left >= spot) {
          indent = o.indent;
          x = o.indent ? spot : left;
        }
      }
      to = { before: near.before, indent };
      bar.style.cssText = `top:${base + near.y}px;left:${x}px;right:0`;
    };
    const roll = () => {
      const by = point.y < 100 ? -14 : point.y > innerHeight - 60 ? 14 : 0;
      if (by) {
        scrollBy(0, by);
        draw();
      }
      timer = requestAnimationFrame(roll);
    };
    const onPoint = (ev: PointerEvent) => {
      point = { x: ev.clientX, y: ev.clientY };
      if (!moving) {
        if (Math.hypot(point.x - began.x, point.y - began.y) < 4) return;
        moving = true;
        document.documentElement.classList.add("is-dragging-line");
        view.dom.append(area, bar);
        roll();
      }
      draw();
    };
    const finish = () => {
      stop?.();
      if (moving && to && view.state.doc.eq(doc)) drop(view, b, to.before, to.indent);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      stop?.();
    };
    const cancel = () => stop?.();
    stop = () => {
      stop = null;
      cancelAnimationFrame(timer);
      area.remove();
      bar.remove();
      document.documentElement.classList.remove("is-dragging-line");
      removeEventListener("pointermove", onPoint);
      removeEventListener("pointerup", finish);
      removeEventListener("pointercancel", cancel);
      removeEventListener("blur", cancel);
      removeEventListener("keydown", onKey, true);
      hide();
    };
    addEventListener("pointermove", onPoint);
    addEventListener("pointerup", finish);
    addEventListener("pointercancel", cancel);
    addEventListener("blur", cancel);
    addEventListener("keydown", onKey, true);
  };

  view.dom.addEventListener("mousemove", onMove);
  view.dom.addEventListener("mouseleave", hide);
  handle.addEventListener("pointerdown", start);
  handle.addEventListener("mousedown", (e) => e.preventDefault()); // 本文のカーソルを動かさない
  return {
    update(u: ViewUpdate) {
      // 動かしている間にほかの人が書き換えたら、行がずれるのでやめる
      if (u.docChanged) {
        stop?.();
        hide();
      } else if (u.geometryChanged && !stop) hide();
    },
    destroy() {
      stop?.();
      view.dom.removeEventListener("mousemove", onMove);
      view.dom.removeEventListener("mouseleave", hide);
      handle.remove();
    },
  };
});

function endOfSection(doc: Text, line: number) {
  const all = headingsOf(doc.toString(), 6);
  const own = all.find((h) => h.line === line + 1);
  let end = (all.find((h) => h.line > line + 1 && h.level <= (own?.level ?? 6))?.line ?? doc.lines + 1) - 2;
  while (end > line && !doc.line(end + 1).text.trim()) end--;
  return end;
}

export const dragLines = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? [] : dragger;
