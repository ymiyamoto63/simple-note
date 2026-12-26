import { redo, undo } from "@codemirror/commands";
import type { Line } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isImeKey } from "../../../kit/ime";
import { cellSpans, cellToText, editTable, looksLikeTsv, parseTsv, setCell, splitRow, type TableOp } from "../domain/table";

/**
 * 表のセルをその場で編集する。描いた表（blocks.ts の TableWidget）のセルに入力欄を重ね、
 * 確定した時に本文の Markdown のそのセルだけを書き換える。
 *
 * 書き換えると表は描き直されるので、「どのセルを編集中か」は表の外に持つ。ほかの人の変更で
 * 表が描き直された時も、書きかけのまま同じ行に入力欄を出し直す。
 */
type Session = {
  /** 編集中の行の先頭の位置（本文が変わったら追いかける）と、編集を始めた時のその行 */
  pos: number;
  line: string;
  col: number;
  /** 始めた時の中身（入力欄での見え方） */
  before: string;
  box: HTMLTextAreaElement;
  close: () => void;
};
const sessions = new WeakMap<EditorView, Session>();
/** 描いてある表 → 本文での位置と行数 */
const tables = new WeakMap<Element, { from: number; lines: number }>();

export const placeTable = (wrap: Element, from: number, source: string) => tables.set(wrap, { from, lines: source.split("\n").length });
/** 手で書かせない列 */
const locked = new WeakMap<Element, number>();
export const lockColumn = (wrap: Element, col: number) => locked.set(wrap, col);
export const lockedColumn = (wrap: Element) => locked.get(wrap);
/** 選んだセルをコピーした時の HTML の印。1列だけでも、セルごとに貼り戻せる */
export const CELLS_MARK = "data-light-cells";
export const tableFrom = (wrap: Element) => tables.get(wrap)?.from ?? 0;

/** 表の中の行（0 が見出し、1 からが中身）と、本文の行番号。間に区切り線の行がある */
export const rowLine = (first: number, row: number) => first + (row ? row + 1 : 0);

function tableAt(view: EditorView, line: number) {
  for (const wrap of view.contentDOM.querySelectorAll(".cm-table-wrap")) {
    const t = tables.get(wrap);
    if (!t || t.from > view.state.doc.length) continue;
    const first = view.state.doc.lineAt(t.from).number;
    if (line >= first && line < first + t.lines) return { wrap, first, ...t };
  }
  return null;
}

export const isEditingCell = (view: EditorView) => sessions.has(view);

/** 本文の line 行目、col 列目のセルを編集し始める。draft は書きかけの続き */
export function openCell(view: EditorView, line: number, col: number, draft?: { text: string; from: number; to: number }) {
  finishCell(view);
  const t = tableAt(view, line);
  if (!t || line === t.first + 1) return false;
  const row = line === t.first ? 0 : line - t.first - 1;
  const cell = t.wrap.querySelector<HTMLElement>(`[data-r="${row}"][data-c="${col}"]`);
  if (!cell) return false;
  const src = view.state.doc.line(line);
  const before = cellToText(splitRow(src.text)[col] ?? "");
  const box = document.createElement("textarea");
  box.className = "cm-cell-input";
  box.rows = 1;
  box.value = draft?.text ?? before;
  box.setAttribute("aria-label", `${row ? `${row}行目` : "見出し"}・${col + 1}列目`);
  box.style.textAlign = cell.style.textAlign;
  const old = [...cell.childNodes];
  cell.replaceChildren(box);
  cell.classList.add("is-editing");
  t.wrap.classList.add("is-editing");
  const s: Session = {
    pos: src.from,
    line: src.text,
    col,
    before,
    box,
    close() {
      cell.replaceChildren(...old);
      cell.classList.remove("is-editing");
      t.wrap.classList.remove("is-editing");
    },
  };
  sessions.set(view, s);
  const fit = () => {
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  };
  box.oninput = fit;
  box.onkeydown = (e) => onKey(view, e);
  box.onpaste = (e) => {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!looksLikeTsv(text) && !e.clipboardData?.getData("text/html").includes(CELLS_MARK)) return;
    // Excel の範囲は、このセルを左上にして広げて入れる
    e.preventDefault();
    changeTable(view, (row, col) => ({ kind: "paste", row, col, cells: parseTsv(text), skip: lockedColumn(t.wrap) }), (row, col) => [row, col]);
  };
  // 描き直しで入力欄が外れた時にも blur が来る。その場では本文を書き換えられないので、落ち着いてから確かめる
  box.onblur = () => setTimeout(() => sessions.get(view) === s && document.activeElement !== box && finishCell(view));
  box.focus();
  fit();
  if (draft) box.setSelectionRange(draft.from, draft.to);
  else box.select();
  return true;
}

/** 編集を始めた行が、今の本文のどこか。書き換えられていたら null */
function findRow(view: EditorView, s: Session): Line | null {
  const { doc } = view.state;
  const at = doc.lineAt(Math.min(s.pos, doc.length));
  if (at.text === s.line) return at;
  let best: Line | null = null;
  for (let n = 1; n <= doc.lines; n++) {
    const l = doc.line(n);
    if (l.text === s.line && (!best || Math.abs(n - at.number) < Math.abs(best.number - at.number))) best = l;
  }
  if (best) return best;
  // 同じ行の別のセルだけが変わった
  const [now, was] = [splitRow(at.text), splitRow(s.line)];
  return now.length === was.length && now[s.col] === was[s.col] && now.some((c, i) => i !== s.col && c && c === was[i]) ? at : null;
}

/** 編集を終える。cancel でなければ本文に書く。終えたセルの行番号と列を返す */
export function finishCell(view: EditorView, cancel = false): { line: number; col: number } | null {
  const s = sessions.get(view);
  if (!s) return null;
  sessions.delete(view);
  s.close();
  const row = findRow(view, s);
  if (!cancel && s.box.value !== s.before) {
    if (!row) lost(s.box.value);
    else replace(view, row.from, row.text, setCell(row.text, s.col, s.box.value));
  }
  return row && { line: row.number, col: s.col };
}

/** 書きかけの間に、ほかの人がその行を書き換えたり消したりした。入力した文字は捨てずに見せる */
const lost = (text: string) =>
  dispatchEvent(new CustomEvent("app-toast", { detail: { text: `ほかの人がこの行を書き換えたため、入力を反映できませんでした：「${text}」`, ms: 12000 } }));

/** 違う所だけを書き換える */
function replace(view: EditorView, from: number, a: string, b: string) {
  if (a === b) return;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  view.dispatch({ changes: { from: from + start, to: from + a.length - end, insert: b.slice(start, b.length - end) }, userEvent: "input.table" });
}

/**
 * 行・列の追加や削除。編集中のセル（無ければ at）を基準に op を決め、終わったら next のセルを編集し続ける。
 * next が null なら編集を終える
 */
export function changeTable(view: EditorView, op: (row: number, col: number) => TableOp, next: (row: number, col: number, rows: number, cols: number) => [number, number] | null, at?: { line: number; col: number }) {
  const cell = finishCell(view) ?? at;
  const t = cell && tableAt(view, cell.line);
  if (!t) return;
  const row = cell.line === t.first ? 0 : cell.line - t.first - 1;
  const last = view.state.doc.line(t.first + t.lines - 1);
  const source = view.state.doc.sliceString(t.from, last.to);
  const after = editTable(source, op(row, cell.col));
  const scroll = scroller(t.wrap).scrollLeft;
  replace(view, t.from, source, after);
  const lines = after.split("\n");
  const to = next(row, cell.col, lines.length - 2, splitRow(lines[0] ?? "").length);
  const now = tableAt(view, t.first);
  if (now) scroller(now.wrap).scrollLeft = scroll;
  if (to) openCell(view, rowLine(t.first, to[0]), to[1]);
}

/** 隣のセルへ。並べ替え・絞り込み中は、見えている順で動く。動けなければ false */
function move(view: EditorView, dr: number, dc: number, wrapRow = false) {
  const s = sessions.get(view);
  const cell = s?.box.closest<HTMLElement>("[data-r]");
  const wrap = cell?.closest(".cm-table-wrap");
  if (!cell || !wrap) return false;
  const rows = [...new Set([...wrap.querySelectorAll<HTMLElement>("[data-r]")].map((c) => Number(c.dataset.r)))];
  const cols = wrap.querySelectorAll('[data-r="0"]').length;
  let r = rows.indexOf(Number(cell.dataset.r));
  let c = Number(cell.dataset.c);
  let row: number | undefined;
  do {
    r += dr;
    c += dc;
    if (wrapRow && c >= cols) [r, c] = [r + 1, 0];
    if (wrapRow && c < 0) [r, c] = [r - 1, cols - 1];
    row = rows[r];
    if (row === undefined || c < 0 || c >= cols) return false;
    // 自動で出しているセルは飛ばす
  } while (wrap.querySelector(`[data-r="${row}"][data-c="${c}"][data-auto]`));
  const line = rowLine(view.state.doc.lineAt(tableFrom(wrap)).number, row);
  const scroll = scroller(wrap).scrollLeft;
  finishCell(view); // セルの書き換えでは行は増減しない
  const now = tableAt(view, line);
  if (now) scroller(now.wrap).scrollLeft = scroll;
  return openCell(view, line, c);
}

function onKey(view: EditorView, e: KeyboardEvent) {
  if (isImeKey(e)) return; // 日本語の変換中
  const box = e.currentTarget as HTMLTextAreaElement;
  const s = sessions.get(view);
  const mod = e.metaKey || e.ctrlKey;
  const handled = () => {
    e.preventDefault();
    e.stopPropagation();
  };
  if (e.key === "Escape") {
    handled();
    finishCell(view, true);
  } else if (e.key === "Enter" && (e.shiftKey || e.altKey)) {
    handled();
    box.setRangeText("\n", box.selectionStart, box.selectionEnd, "end");
    box.dispatchEvent(new Event("input"));
  } else if (e.key === "Enter") {
    handled();
    if (!move(view, 1, 0)) finishCell(view);
  } else if (e.key === "Tab") {
    handled();
    if (move(view, 0, e.shiftKey ? -1 : 1, true)) return;
    if (e.shiftKey) finishCell(view);
    else changeTable(view, () => ({ kind: "insertRow", row: Number.MAX_SAFE_INTEGER }), (_r, _c, rows) => [rows, 0]); // 最後のセルなら行を足す
  } else if (e.altKey && !e.shiftKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    handled();
    // 上のボタンと同じ動き（tableWidget.ts）
    box.closest(".cm-table-wrap")?.querySelector(`[data-act="${e.key === "ArrowUp" ? "rowUp" : "rowDown"}"]`)?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  } else if (e.key === "ArrowUp" && !e.shiftKey && !box.value.slice(0, box.selectionStart).includes("\n")) {
    handled();
    move(view, -1, 0);
  } else if (e.key === "ArrowDown" && !e.shiftKey && !box.value.slice(box.selectionEnd).includes("\n")) {
    handled();
    move(view, 1, 0);
  } else if (mod && /^[zy]$/i.test(e.key) && box.value === s?.before) {
    // このセルにまだ何も打っていなければ、表への変更を戻す・やり直す
    handled();
    const at = finishCell(view, true);
    (e.key.toLowerCase() === "y" || e.shiftKey ? redo : undo)(view);
    if (at && at.line <= view.state.doc.lines) openCell(view, at.line, at.col);
  }
}

/** 本文の pos があるセル。描いてある表の中でなければ null */
export function cellAt(view: EditorView, pos: number) {
  const line = view.state.doc.lineAt(pos);
  const t = tableAt(view, line.number);
  if (!t || line.number === t.first + 1) return null;
  const spans = cellSpans(line.text);
  const col = spans.findIndex((s) => pos - line.from >= s.from && pos - line.from <= s.to);
  const span = spans[col];
  if (!span) return null;
  const row = line.number === t.first ? 0 : line.number - t.first - 1;
  return { wrap: t.wrap, line: line.number, /** 表の最後の行 */ last: t.first + t.lines - 1, col, from: line.from + span.from, to: line.from + span.to, cell: t.wrap.querySelector<HTMLElement>(`[data-r="${row}"][data-c="${col}"]`) };
}

/** 本文が変わったら位置を追いかけ、表が描き直されて入力欄が外れたら出し直す */
export const tableEditing = EditorView.updateListener.of((u) => {
  const s = sessions.get(u.view);
  if (!s) return;
  if (u.docChanged) s.pos = u.changes.mapPos(s.pos, 1);
  if (s.box.isConnected) return;
  const draft = { text: s.box.value, from: s.box.selectionStart, to: s.box.selectionEnd };
  const row = findRow(u.view, s);
  sessions.delete(u.view);
  if (!row) {
    if (draft.text !== s.before) lost(draft.text);
    return;
  }
  if (openCell(u.view, row.number, s.col, draft)) return;
  // 画面の外に出て表ごと消えた。書きかけは本文に入れておく（更新の途中なので、終わってから）
  if (draft.text !== s.before) {
    sessions.set(u.view, s);
    queueMicrotask(() => sessions.get(u.view) === s && finishCell(u.view));
  }
});

/** 横に送られるのは、枠の中の表の部分 */
function scroller(wrap: Element): Element {
  return wrap.querySelector(":scope > .cm-table-grid") ?? wrap;
}
