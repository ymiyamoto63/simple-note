import { redo, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { escapeHtml } from "../../../note/html";
import { cellToText, parseTsv, setCell, splitRow, toTsv } from "../domain/table";
import { CELLS_MARK, changeTable, finishCell, isEditingCell, lockedColumn, openCell, rowLine, tableFrom } from "./tableEdit";

/**
 * 表のセルをいくつか選ぶ（ドラッグか Shift+クリック）。コピー・切り取り・貼り付け・消去ができる。
 * 選んだ所は、描いてある表の上だけの物。表が描き直されたら（ほかの人の変更など）選び直してもらう
 */
type Spot = { row: number; col: number };
type Picked = { wrap: HTMLElement; from: Spot; to: Spot; unlisten: () => void };
const picks = new WeakMap<EditorView, Picked>();

const cellsOf = (wrap: Element) => [...wrap.querySelectorAll<HTMLElement>(".cm-table [data-r]")];
const spotOf = (cell: HTMLElement): Spot => ({ row: Number(cell.dataset.r), col: Number(cell.dataset.c) });
/** 見えている行を、見えている順に（並べ替え・絞り込みの間も、見たとおりに選ぶ） */
const rowsOf = (wrap: Element) => [...new Set(cellsOf(wrap).map((c) => Number(c.dataset.r)))];

/** 選んだ所の、行（見えている順）と列 */
function area({ wrap, from, to }: Picked) {
  const rows = rowsOf(wrap);
  const [a, b] = [rows.indexOf(from.row), rows.indexOf(to.row)];
  const [left, right] = [Math.min(from.col, to.col), Math.max(from.col, to.col)];
  return { rows: rows.slice(Math.min(a, b), Math.max(a, b) + 1), cols: Array.from({ length: right - left + 1 }, (_, i) => left + i) };
}

function draw(p: Picked) {
  const { rows, cols } = area(p);
  for (const c of cellsOf(p.wrap)) {
    const { row, col } = spotOf(c);
    c.classList.toggle("is-picked", rows.includes(row) && cols.includes(col));
  }
}

export function dropRange(view: EditorView) {
  const p = picks.get(view);
  if (!p) return;
  picks.delete(view);
  p.unlisten();
  p.wrap.classList.remove("is-picking");
  for (const c of p.wrap.querySelectorAll(".is-picked")) c.classList.remove("is-picked");
}

function pick(view: EditorView, wrap: HTMLElement, from: Spot, to: Spot) {
  dropRange(view);
  // コピーなどの知らせは、ブラウザが「文字のカーソルがある所」に送ることがあるので、外側で先に受け取る
  const on = (e: ClipboardEvent) => document.activeElement === wrap && (e.type === "paste" ? onPaste : onCopy)(view, p, e);
  const types = ["copy", "cut", "paste"] as const;
  for (const t of types) document.addEventListener(t, on, true);
  const p: Picked = { wrap, from, to, unlisten: () => types.forEach((t) => document.removeEventListener(t, on, true)) };
  picks.set(view, p);
  wrap.classList.add("is-picking");
  draw(p);
  // キーとコピーを受け取る
  wrap.tabIndex = -1;
  wrap.focus({ preventScroll: true });
}

/** その位置のセル。書きかけを確定すると表は描き直されるので、画面の上の位置から探し直す */
const cellUnder = (view: EditorView, e: MouseEvent) => {
  const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-r]");
  const wrap = cell?.closest<HTMLElement>(".cm-table-wrap");
  return cell && wrap && view.contentDOM.contains(wrap) ? { cell, wrap } : null;
};

/** セルを押した所から始める。ほかのセルまで引いたら、そこまでを選ぶ */
export function trackDrag(view: EditorView, start: HTMLElement) {
  const at = tableFrom(start.closest(".cm-table-wrap") ?? start);
  const from = spotOf(start);
  const move = (e: MouseEvent) => {
    if (!e.buttons) return stop();
    const found = cellUnder(view, e);
    if (!found || tableFrom(found.wrap) !== at) return;
    const to = spotOf(found.cell);
    const now = picks.get(view);
    if (!now && to.row === from.row && to.col === from.col) return;
    e.preventDefault();
    if (now?.to.row === to.row && now.to.col === to.col) return;
    if (!isEditingCell(view)) return pick(view, found.wrap, from, to);
    finishCell(view);
    const again = cellUnder(view, e);
    if (again) pick(view, again.wrap, from, to);
  };
  const stop = () => {
    removeEventListener("mousemove", move);
    removeEventListener("mouseup", stop);
  };
  addEventListener("mousemove", move);
  addEventListener("mouseup", stop);
}

/** Shift+クリック。書いているセル（か、選んである所の始まり）から cell までを選ぶ。始まりが無ければ false */
export function extendTo(view: EditorView, cell: HTMLElement, e: MouseEvent): boolean {
  const wrap = cell.closest<HTMLElement>(".cm-table-wrap");
  const now = picks.get(view);
  const editing = wrap?.querySelector<HTMLElement>("[data-r].is-editing");
  const from = now?.wrap === wrap ? now?.from : editing && spotOf(editing);
  if (!wrap || !from) return false;
  finishCell(view);
  const found = cellUnder(view, e);
  if (found) pick(view, found.wrap, from, spotOf(found.cell));
  return true;
}

/** 選んだ所の文字。画面に自動で出している値も、見えているとおりに写す */
function texts(view: EditorView, p: Picked): string[][] {
  const { rows, cols } = area(p);
  const first = view.state.doc.lineAt(tableFrom(p.wrap)).number;
  return rows.map((r) => {
    const source = splitRow(view.state.doc.line(rowLine(first, r)).text);
    return cols.map((c) => {
      const cell = p.wrap.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`);
      return cell?.classList.contains("is-auto") ? (cell.textContent ?? "") : cellToText(source[c] ?? "");
    });
  });
}

function clear(view: EditorView, p: Picked) {
  const { rows, cols } = area(p);
  const locked = lockedColumn(p.wrap);
  const first = view.state.doc.lineAt(tableFrom(p.wrap)).number;
  const changes = rows.flatMap((r) => {
    const line = view.state.doc.line(rowLine(first, r));
    const before = splitRow(line.text);
    const next = cols.filter((c) => (r === 0 || c !== locked) && before[c]).reduce((text, c) => setCell(text, c, ""), line.text);
    return next === line.text ? [] : [{ from: line.from, to: line.to, insert: next }];
  });
  if (!changes.length) return;
  const at = tableFrom(p.wrap);
  view.dispatch({ changes, userEvent: "delete.table" });
  pickAgain(view, at, p);
}

/** 書き換えると表は描き直されるので、同じ所を選び直す */
function pickAgain(view: EditorView, at: number, p: Picked) {
  const wrap = [...view.contentDOM.querySelectorAll<HTMLElement>(".cm-table-wrap")].find((w) => tableFrom(w) === at);
  if (wrap) pick(view, wrap, p.from, p.to);
}

function onKey(view: EditorView, p: Picked, e: KeyboardEvent) {
  const mod = e.metaKey || e.ctrlKey;
  const done = () => {
    e.preventDefault();
    e.stopPropagation();
  };
  const rows = rowsOf(p.wrap);
  const cols = p.wrap.querySelectorAll('.cm-table [data-r="0"]').length;
  const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
  if (e.key === "Escape") {
    done();
    dropRange(view);
    p.wrap.blur();
  } else if (e.key === "Delete" || e.key === "Backspace") {
    done();
    clear(view, p);
  } else if (mod && e.key.toLowerCase() === "a") {
    done();
    pick(view, p.wrap, { row: rows[0] ?? 0, col: 0 }, { row: rows.at(-1) ?? 0, col: cols - 1 });
  } else if (mod && /^[zy]$/i.test(e.key)) {
    done();
    const at = tableFrom(p.wrap);
    (e.key.toLowerCase() === "y" || e.shiftKey ? redo : undo)(view);
    pickAgain(view, at, p);
  } else if (step && e.shiftKey) {
    done();
    const row = rows[rows.indexOf(p.to.row) + (step[0] ?? 0)];
    const col = p.to.col + (step[1] ?? 0);
    if (row !== undefined && col >= 0 && col < cols) pick(view, p.wrap, p.from, { row, col });
  } else if (!mod && !e.altKey && (step || e.key === "Enter" || e.key === "Tab" || e.key === "F2" || e.key === "Process" || [...e.key].length === 1)) {
    // 始まりのセルに書き始める。欄に移ってから届くので、打った文字も入る（中身は全部選ばれているので置き換わる）
    if ([...e.key].length > 1 && e.key !== "Process") done();
    else e.stopPropagation();
    const { from, wrap } = p;
    dropRange(view);
    openCell(view, rowLine(view.state.doc.lineAt(tableFrom(wrap)).number, from.row), from.col);
  }
}

function onCopy(view: EditorView, p: Picked, e: ClipboardEvent) {
  const cells = texts(view, p);
  const td = (s: string) => `<td style="border:1px solid #ccc;padding:4px 8px">${escapeHtml(s).replace(/\n/g, "<br>")}</td>`;
  e.clipboardData?.setData("text/plain", toTsv(cells));
  e.clipboardData?.setData("text/html", `<table ${CELLS_MARK} style="border-collapse:collapse">${cells.map((r) => `<tr>${r.map(td).join("")}</tr>`).join("")}</table>`);
  e.preventDefault();
  e.stopPropagation();
  if (e.type === "cut") clear(view, p);
}

function onPaste(view: EditorView, p: Picked, e: ClipboardEvent) {
  const text = e.clipboardData?.getData("text/plain");
  if (!text) return;
  e.preventDefault();
  e.stopPropagation();
  const { rows, cols } = area(p);
  const [row = 0, col = 0] = [rows[0], cols[0]];
  const line = rowLine(view.state.doc.lineAt(tableFrom(p.wrap)).number, row);
  const skip = lockedColumn(p.wrap);
  dropRange(view);
  changeTable(view, () => ({ kind: "paste", row, col, cells: parseTsv(text), skip }), () => null, { line, col });
}

/** 描いた表に、選んでいる間のキーをつなぐ */
export function listenRange(view: EditorView, wrap: HTMLElement) {
  wrap.onkeydown = (e) => {
    const p = picks.get(view);
    if (p?.wrap === wrap && e.target === wrap) onKey(view, p, e);
  };
  wrap.onblur = () => picks.get(view)?.wrap === wrap && dropRange(view);
}
