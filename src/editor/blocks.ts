import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateEffect, StateField, type Text, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType, keymap } from "@codemirror/view";
import { marksField, marksIn, readMarks } from "./marks";
import { editorEnv, type SavedToggles, type ToggleOpenMap } from "./env";
import { isImeKey } from "../lib/ime";
import { fontReady } from "../lib/font";
import { getTheme, onThemeChange, type Theme } from "../lib/theme";
import { fenceScanner } from "../lib/fence";
import { formatTable, splitRow } from "../lib/table";
import { changeTable, finishCell, isEditingCell, openCell, placeTable, tableEditing, tableFrom } from "./tableEdit";
import { AGG_LABEL, AGG_ORDER, type AggKind, aggregate, aggregateAcross, columnInfo, filterRows, formatNum, parseFilter, sortRows } from "../lib/tableView";
import { isNumberColumn, readSchedule, scheduleColumns } from "../lib/schedule";
import { OkfWidget, okfRange } from "./okf";
import { drawSchedule } from "./scheduleView";

/**
 * 複数行にまたがる描画（トグル・表・Mermaid）。ブロック置換は StateField から出す必要がある。
 * どれもカーソルが中に入ると生の Markdown に戻る。表はその場でも編集できる（tableEdit.ts）。
 */

// ---------- トグル（<details><summary>） ----------

export type Toggle = {
  index: number;
  /** 開閉状態を覚えるときの名前。summary の文字＋同じ文字の何個目か（前にトグルが増減してもずれない） */
  key: string;
  depth: number;
  from: number; // <details> 行の先頭
  to: number; // </details> 行の末尾
  headerTo: number; // summary 行の末尾
  footerFrom: number; // </details> 行の先頭
  summary: string;
  defaultOpen: boolean;
};

const OPEN_RE = /^\s*<details(\s+open)?\s*>\s*(?:<summary>(.*?)<\/summary>\s*)?$/i;
const SUMMARY_RE = /^\s*<summary>(.*?)<\/summary>\s*$/i;
const CLOSE_RE = /^\s*<\/details>\s*$/i;
const stripTags = (s: string) => s.replace(/<[^>]+>/g, "").trim();

export function findToggles(doc: Text): Toggle[] {
  const out: Toggle[] = [];
  const stack: Omit<Toggle, "to" | "footerFrom">[] = [];
  const seen = new Map<string, number>();
  const inFence = fenceScanner();
  let index = 0;
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const text = line.text;
    if (inFence(text)) continue;
    const m = OPEN_RE.exec(text);
    if (m) {
      let summary = m[2];
      let headerTo = line.to;
      if (summary === undefined && i < doc.lines) {
        const next = doc.line(i + 1);
        const s = SUMMARY_RE.exec(next.text);
        if (s) {
          summary = s[1];
          headerTo = next.to;
          i++;
        }
      }
      const label = stripTags(summary ?? "");
      const n = seen.get(label) ?? 0;
      seen.set(label, n + 1);
      stack.push({ index: index++, key: `${label}#${n}`, depth: stack.length + 1, from: line.from, headerTo, summary: summary ?? "詳細", defaultOpen: !!m[1] });
      continue;
    }
    if (CLOSE_RE.test(text) && stack.length) {
      const t = stack.pop()!;
      out.push({ ...t, to: line.to, footerFrom: line.from });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

export const setToggle = StateEffect.define<{ key: string; open: boolean }>();
export const loadToggleState = StateEffect.define<SavedToggles>();

/** 以前の保存形式（トグルの通し番号の配列）を、今の本文のトグル名へ読み替える */
export function migrateToggles(saved: SavedToggles, doc: Text): ToggleOpenMap {
  if (!Array.isArray(saved)) return saved ?? {};
  const out: ToggleOpenMap = {};
  for (const t of findToggles(doc)) {
    const v = saved[t.index];
    if (typeof v === "boolean") out[t.key] = v;
  }
  return out;
}

const toggleOpen = StateField.define<ToggleOpenMap>({
  create: () => ({}),
  update(v, tr) {
    for (const e of tr.effects) {
      if (e.is(loadToggleState)) v = migrateToggles(e.value, tr.state.doc);
      if (e.is(setToggle)) v = { ...v, [e.value.key]: e.value.open };
    }
    return v;
  },
});

const isOpen = (state: EditorState, t: Toggle) => state.field(toggleOpen)[t.key] ?? t.defaultOpen;

/**
 * カーソルを人が動かしたか。ページを開いた直後のカーソル（先頭）では、
 * 先頭のトグルや表を生の Markdown に戻さない。
 */
export const hideRaw = StateEffect.define<null>();
const cursorPlaced = StateField.define<boolean>({
  create: () => false,
  update(v, tr) {
    if (tr.effects.some((e) => e.is(hideRaw))) return false;
    if (tr.selection && tr.annotation(Transaction.userEvent) !== undefined) return true;
    return v;
  },
});

/** スマホなど指で触る画面か。summary の文字をタップしたら開閉する */
const coarsePointer = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** 中に印（検索で見つかった言葉・変わった行）があるブロックに付けるクラス */
function markClass(marks: string) {
  const m = readMarks(marks);
  return (m.hits.length ? " has-hit" : "") + (m.changed.length || m.removed.length ? " has-changed" : "");
}

class ToggleWidget extends WidgetType {
  constructor(readonly t: Toggle, readonly open: boolean, readonly marks = "") {
    super();
  }
  eq(o: ToggleWidget) {
    return o.open === this.open && o.marks === this.marks && o.t.summary === this.t.summary && o.t.index === this.t.index && o.t.from === this.t.from && o.t.depth === this.t.depth;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = `cm-toggle depth-${this.t.depth}` + (this.open ? " is-open" : "") + markClass(this.marks);
    const arrow = document.createElement("span");
    arrow.className = "cm-toggle-arrow";
    arrow.setAttribute("role", "button");
    arrow.tabIndex = 0;
    arrow.setAttribute("aria-expanded", String(this.open));
    arrow.onclick = (e) => {
      e.preventDefault();
      flipToggle(view, this.t);
    };
    arrow.onkeydown = (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      flipToggle(view, this.t);
    };
    const label = document.createElement("span");
    label.className = "cm-toggle-summary";
    label.textContent = stripTags(this.t.summary) || "詳細";
    label.onclick = (e) => {
      e.preventDefault();
      // 指で触る画面では、閉じたトグルの文字のタップは開閉（▶ は小さくて押しにくい）。開いていれば編集
      if (!this.open && coarsePointer()) {
        flipToggle(view, this.t);
        return;
      }
      // summary の文字をクリックしたら、そこを編集できるようにする
      view.dispatch({ selection: { anchor: this.t.headerTo - "</summary>".length }, userEvent: "select.pointer" });
      view.focus();
    };
    el.append(arrow, label);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

class EmptyBlock extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-toggle-end";
    return el;
  }
}

/** pos が閉じたトグルの中なら、それを開く指示。見せるために開くだけなので、開閉は覚えない */
export function revealEffects(state: EditorState, pos: number): StateEffect<unknown>[] {
  return findToggles(state.doc)
    .filter((t) => pos > t.headerTo && pos < t.to && !isOpen(state, t))
    .map((t) => setToggle.of({ key: t.key, open: true }));
}

export function flipToggle(view: EditorView, drawnAt: Toggle) {
  const { state } = view;
  // 描いた後に中を書き足していると終わりの位置がずれているので、今の本文で調べ直す
  const t = findToggles(state.doc).find((x) => x.key === drawnAt.key) ?? drawnAt;
  const open = !isOpen(state, t);
  const effects: StateEffect<unknown>[] = [setToggle.of({ key: t.key, open })];
  // 閉じる時にカーソルが中（前後の端も含む）にあると生のHTMLが見えたままになるので、外へ出す。
  // 本文の末尾・先頭のトグルで外に行き場がなければ、次にカーソルを動かすまで生のHTMLを隠す
  const inside = state.selection.ranges.some((r) => r.from <= t.to && r.to >= t.from);
  let selection: { anchor: number } | undefined;
  if (!open && inside) {
    if (t.to < state.doc.length) selection = { anchor: t.to + 1 };
    else if (t.from > 0) selection = { anchor: t.from - 1 };
    else effects.push(hideRaw.of(null));
  }
  view.dispatch({ effects, selection });
  const env = view.state.facet(editorEnv);
  env?.toggles.save(view.state.field(toggleOpen));
}

// ---------- 表 ----------

type Cell = { text: string; pos: number };
function parseTable(doc: Text, from: number, to: number): { rows: Cell[][]; aligns: string[] } {
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(to).number;
  const rows: Cell[][] = [];
  let aligns: string[] = [];
  for (let l = first; l <= last; l++) {
    const line = doc.line(l);
    if (l === first + 1) {
      aligns = splitRow(line.text).map((a) => {
        a = a.trim();
        return a.startsWith(":") && a.endsWith(":") ? "center" : a.endsWith(":") ? "right" : "left";
      });
      continue;
    }
    const cells = splitRow(line.text);
    // セルの位置（クリックでそのセルにカーソルを置くため）
    let cursor = line.from;
    const out: Cell[] = cells.map((text) => {
      const at = text ? line.text.indexOf(text, cursor - line.from) : -1;
      const pos = at >= 0 ? line.from + at : cursor;
      cursor = at >= 0 ? pos + text.length : cursor;
      return { text, pos };
    });
    rows.push(out);
  }
  return { rows, aligns };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
function inlineHtml(s: string) {
  // コードの中の * などは飾りとして読まないよう、先によけておく
  const codes: string[] = [];
  return esc(s.replace(/\\\|/g, "|"))
    .replace(/&lt;br\s*\/?&gt;/gi, "<br>")
    .replace(/`([^`]+)`/g, (_m, c: string) => `\u0000${codes.push(c) - 1}\u0000`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t, u) => (/^(https?:|\/|attachments\/)/.test(u) ? `<a class="cm-link" data-href="${u}">${t}</a>` : t))
    .replace(/\u0000(\d+)\u0000/g, (_m, i) => `<code>${codes[Number(i)] ?? ""}</code>`);
}

/**
 * 表の見え方（並べ替え・絞り込み・集計の種類）。本文には書かず、開いている間だけ覚える。
 * 編集して描き直しても同じ見え方を保つよう、見出しと「同じ見出しの何個目か」で見分ける。
 */
type TableViewState = { sort: { col: number; dir: 1 | -1 } | null; filter: string; agg: Record<number, AggKind>; rowAgg: AggKind; filterOpen: boolean; schedule: boolean; scroll: number | null };
const tableViews = new WeakMap<EditorView, Map<string, TableViewState>>();
function viewStateFor(view: EditorView, key: string): TableViewState {
  let m = tableViews.get(view);
  if (!m) tableViews.set(view, (m = new Map()));
  let st = m.get(key);
  if (!st) m.set(key, (st = { sort: null, filter: "", agg: {}, rowAgg: "sum", filterOpen: false, schedule: false, scroll: null }));
  return st;
}

const EDIT_ACTIONS = [
  ["above", "上に行", "上に行を追加"],
  ["below", "下に行", "下に行を追加"],
  ["delRow", "行を削除", "この行を削除"],
  ["left", "左に列", "左に列を追加"],
  ["right", "右に列", "右に列を追加"],
  ["delCol", "列を削除", "この列を削除"],
  ["raw", "Markdown", "表を Markdown のまま編集"],
] as const;
/** 描いた表 → 元のウィジェット */
const drawn = new WeakMap<HTMLElement, TableWidget>();
const PENCIL = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>`;

class TableWidget extends WidgetType {
  constructor(readonly source: string, readonly from: number, readonly to: number, readonly marks = "", readonly key = "") {
    super();
  }
  eq(o: TableWidget) {
    return o.source === this.source && o.key === this.key && o.from === this.from && o.marks === this.marks;
  }
  /** 表より上が変わって位置だけずれた時は、描き直さない（編集中のセルや絞り込みの入力を保つ） */
  updateDOM(dom: HTMLElement) {
    const w = drawn.get(dom);
    if (w?.source !== this.source || w.key !== this.key || w.marks !== this.marks) return false;
    drawn.set(dom, this);
    placeTable(dom, this.from, this.source);
    return true;
  }
  toDOM(view: EditorView) {
    const { rows, aligns } = parseTable(view.state.doc, this.from, this.to);
    const header = rows[0] ?? [];
    const body = rows.slice(1).map((cells) => ({ cells: cells.map((c) => c.text), src: cells }));
    const ncol = Math.max(header.length, ...body.map((r) => r.cells.length));
    const plan = scheduleColumns(header.map((h) => h.text));
    // 番号の列は足しても意味が無いので、数の列とみなさない（並べ替えも 1.2 → 1.10 の順になる）
    const infos = Array.from({ length: ncol }, (_, j) => ({ ...columnInfo(body.map((r) => r.cells), j), ...(isNumberColumn(header[j]?.text ?? "") && { numeric: false }) }));
    const numericCols = infos.flatMap((info, j) => (info.numeric && j !== plan?.progress ? [j] : []));
    const aggOf = (j: number): AggKind => st.agg[j] ?? (j === plan?.progress ? "avg" : "sum");
    const hasNumeric = numericCols.length > 0;
    // 印の付いた行・セルを探す（位置は本文の文字位置）
    const found = readMarks(this.marks);
    const lineHas = (cells: Cell[], list: number[]) => {
      const line = cells[0] && view.state.doc.lineAt(cells[0].pos);
      return !!line && list.some((p) => p + this.from >= line.from && p + this.from <= line.to);
    };
    const rowClass = (cells: Cell[]) => [lineHas(cells, found.changed) && "is-changed", lineHas(cells, found.removed) && "is-removed-here"].filter(Boolean).join(" ");
    const isHit = (c?: Cell) => !!c && found.hits.some((p) => p + this.from >= c.pos && p + this.from < c.pos + c.text.length);
    const st = viewStateFor(view, this.key);

    // 並べ替えなどで後から描き直す時には、表の位置がずれていることがある。印は今のうちに決めておく
    const looks = new Map(body.map((r) => [r, { row: rowClass(r.src), hits: r.src.map(isHit) }]));

    const wrap = document.createElement("div");
    wrap.className = "cm-table-wrap";
    drawn.set(wrap, this);
    placeTable(wrap, this.from, this.source);
    // 引用（>）の中の表は、行の頭の記号ごと書き換えてしまうので、その場では編集しない
    const editable = !/^\s*>/.test(this.source);
    // 道具（絞り込み）: 行が多い表か、絞り込み中の時だけ出す
    const tools = document.createElement("div");
    tools.className = "cm-table-tools";
    const filterBtn = document.createElement("button");
    filterBtn.type = "button";
    filterBtn.className = "cm-table-filter-btn";
    filterBtn.title = "絞り込み（例: 佐藤　担当:佐藤　金額>1000　-完了）";
    filterBtn.textContent = "絞り込み";
    const input = document.createElement("input");
    input.className = "cm-table-filter";
    input.placeholder = "絞り込み（例: 担当:佐藤 金額>1000 -完了）";
    input.value = st.filter;
    const count = document.createElement("span");
    count.className = "cm-table-count";
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "cm-table-reset";
    reset.textContent = "元の並び";
    const csvBtn = document.createElement("button");
    csvBtn.type = "button";
    csvBtn.className = "cm-table-export";
    csvBtn.dataset.fmt = "csv";
    csvBtn.textContent = "CSV";
    csvBtn.title = "表示中の行を CSV でダウンロード";
    const xlsxBtn = document.createElement("button");
    xlsxBtn.type = "button";
    xlsxBtn.className = "cm-table-export";
    xlsxBtn.dataset.fmt = "xlsx";
    xlsxBtn.textContent = "Excel";
    xlsxBtn.title = "表示中の行を Excel（.xlsx）でダウンロード";
    const spacer = document.createElement("span");
    spacer.className = "cm-table-spacer";
    const planBtn = document.createElement("button");
    planBtn.type = "button";
    planBtn.className = "cm-table-plan";
    if (plan) tools.append(planBtn);
    tools.append(filterBtn, input, count, reset, spacer, csvBtn, xlsxBtn);
    // セルを編集している間は、行と列の操作に切り替える
    const editTools = document.createElement("div");
    editTools.className = "cm-table-tools cm-table-edit";
    for (const [act, text, title] of EDIT_ACTIONS) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.act = act;
      b.textContent = text;
      b.title = title;
      editTools.append(b);
    }
    const adder = (act: string, title: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `cm-table-add is-${act}`;
      b.dataset.act = act;
      b.textContent = "+";
      b.title = title;
      b.setAttribute("aria-label", title);
      return b;
    };

    const table = document.createElement("table");
    table.className = "cm-table";
    const thead = document.createElement("thead");
    const htr = document.createElement("tr");
    for (let j = 0; j < ncol; j++) {
      const c = header[j];
      const th = document.createElement("th");
      if (isHit(c)) th.className = "is-hit";
      th.innerHTML = inlineHtml(c?.text ?? "");
      th.style.textAlign = aligns[j] ?? "left";
      th.dataset.col = String(j);
      th.title = "クリックで並べ替え（表示だけ。本文は変わりません）";
      const mark = document.createElement("span");
      mark.className = "cm-sort-mark";
      th.appendChild(mark);
      th.dataset.r = "0";
      th.dataset.c = String(j);
      if (editable) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "cm-th-edit";
        b.title = "見出しを編集";
        b.setAttribute("aria-label", "見出しを編集");
        b.innerHTML = PENCIL;
        th.appendChild(b);
      }
      htr.appendChild(th);
    }
    if (hasNumeric) {
      const th = document.createElement("th");
      th.dataset.rowAgg = "true";
      th.textContent = `行集計: ${AGG_LABEL[st.rowAgg]}`;
      th.title = "クリックで行方向の集計を切り替え";
      htr.appendChild(th);
    }
    htr.className = rowClass(header);
    thead.appendChild(htr);
    const tbody = document.createElement("tbody");
    const tfoot = document.createElement("tfoot");
    table.append(thead, tbody, tfoot);
    const grid = document.createElement("div");
    grid.className = "cm-table-grid";
    grid.append(table);
    wrap.append(tools, grid);
    if (editable) {
      tools.after(editTools);
      grid.append(adder("addCol", "右に列を追加"), adder("addRow", "下に行を追加"));
    }

    const visible = () => {
      const conds = parseFilter(st.filter, header.map((h) => h.text));
      let shown = filterRows(body, conds);
      if (st.sort) shown = sortRows(shown, st.sort.col, st.sort.dir, infos[st.sort.col]?.numeric ?? false);
      return shown;
    };
    const render = () => {
      const shown = visible();
      tbody.textContent = "";
      for (const r of shown) {
        const tr = document.createElement("tr");
        tr.className = looks.get(r)!.row;
        for (let j = 0; j < ncol; j++) {
          const c = r.src[j];
          const td = document.createElement("td");
          if (looks.get(r)!.hits[j]) td.className = "is-hit";
          td.innerHTML = inlineHtml(c?.text ?? "");
          td.style.textAlign = aligns[j] ?? (infos[j].numeric ? "right" : "left");
          td.dataset.r = String(body.indexOf(r) + 1);
          td.dataset.c = String(j);
          tr.appendChild(td);
        }
        if (hasNumeric) {
          const td = document.createElement("td");
          const { value, info } = aggregateAcross(r.cells, numericCols, st.rowAgg);
          td.dataset.rowAgg = "true";
          td.style.textAlign = "right";
          td.title = `行方向の${AGG_LABEL[st.rowAgg]}。クリックで切り替え`;
          // 何の集計かは列の見出し（行集計: 合計）にあるので、マスには数字だけ
          td.textContent = value === null ? "—" : formatNum(value, info, st.rowAgg);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      htr.querySelectorAll<HTMLElement>("th[data-col]").forEach((th, j) => {
        const on = st.sort?.col === j;
        th.classList.toggle("is-sorted", on);
        th.querySelector(".cm-sort-mark")!.textContent = on ? (st.sort!.dir === 1 ? " ▲" : " ▼") : "";
      });
      if (hasNumeric) htr.querySelector<HTMLElement>("th[data-row-agg]")!.textContent = `行集計: ${AGG_LABEL[st.rowAgg]}`;
      // 集計行: 数の列ごとに表示中の行を集計する
      tfoot.textContent = "";
      if (infos.some((i) => i.numeric) && body.length > 1) {
        const tr = document.createElement("tr");
        const cells = shown.map((r) => r.cells);
        for (let j = 0; j < ncol; j++) {
          const td = document.createElement("td");
          td.style.textAlign = infos[j].numeric ? "right" : "left";
          if (infos[j].numeric) {
            const kind = aggOf(j);
            const v = aggregate(cells, j, kind);
            td.dataset.agg = String(j);
            td.title = `クリックで ${AGG_ORDER.map((k) => AGG_LABEL[k]).join("→")}`;
            td.innerHTML = `<span class="cm-agg-label">${AGG_LABEL[kind]}</span> ${v === null ? "—" : esc(formatNum(v, infos[j], kind))}`;
          }
          tr.appendChild(td);
        }
        if (hasNumeric) tr.appendChild(document.createElement("td"));
        tfoot.appendChild(tr);
      }
      const active = !!st.filter || !!st.sort;
      wrap.classList.toggle("is-active", active);
      wrap.classList.toggle("is-filtering", st.filterOpen || !!st.filter);
      count.textContent = st.filter ? `${shown.length} / ${body.length}行` : "";
      reset.hidden = !active;
      renderPlan(shown);
    };
    /** 予定表。表は隠すだけにして、同じ行を横棒で見せる */
    let chart: HTMLElement | null = null;
    const renderPlan = (shown: typeof body) => {
      chart?.remove();
      chart = null;
      const on = !!plan && st.schedule;
      wrap.classList.toggle("is-schedule", on);
      planBtn.textContent = on ? "表に戻る" : "予定表";
      planBtn.title = on ? "" : "開始と終了の列を、横棒の予定表で見る（本文は変わりません）";
      if (!on) return;
      const s = readSchedule(shown.map((r) => r.cells), plan!);
      if (s) chart = drawSchedule(s);
      else {
        chart = document.createElement("div");
        chart.className = "cm-schedule is-empty";
        chart.textContent = st.filter ? "条件に合う、日付の入った行がありません" : "開始・終了に日付（12/25 や 2026-12-25）を入れると、ここに予定が並びます";
      }
      chart.querySelectorAll<HTMLElement>("[data-row]").forEach((e) => (e.dataset.row = String(body.indexOf(shown[Number(e.dataset.row)]) + 1)));
      grid.before(chart);
      // 描き直しても見ていた所を保つ。初めて開く時は今日のあたりを出す
      const box = chart;
      const scroll = () => (box.scrollLeft = st.scroll ?? Math.max(0, Number(box.dataset.today ?? 0) - 120));
      box.onscroll = () => box.isConnected && (st.scroll = box.scrollLeft);
      if (box.isConnected) scroll();
      else requestAnimationFrame(scroll);
    };
    render();

    input.oninput = () => {
      st.filter = input.value;
      render();
    };
    input.onkeydown = (e) => {
      if (e.key === "Escape" && !isImeKey(e)) {
        st.filter = "";
        st.filterOpen = false;
        input.value = "";
        render();
        view.focus();
      }
      e.stopPropagation();
    };
    wrap.onmousedown = (e) => {
      const target = e.target as HTMLElement;
      if (e.button !== 0 || target.closest("a.cm-link, .cm-cell-input") || target === input) return;
      e.preventDefault();
      const first = () => view.state.doc.lineAt(tableFrom(wrap)).number;
      const lineOf = (row: number) => first() + (row ? row + 1 : 0);
      const act = target.closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act) {
        const end = { line: lineOf(body.length), col: ncol - 1 };
        if (act === "addRow") changeTable(view, () => ({ kind: "insertRow", row: body.length + 1 }), (_r, _c, rows) => [rows, 0], end);
        else if (act === "addCol") changeTable(view, () => ({ kind: "insertCol", col: ncol }), (_r, _c, _n, cols) => [0, cols - 1], end);
        else if (act === "above") changeTable(view, (row) => ({ kind: "insertRow", row: Math.max(1, row) }), (row, col) => [Math.max(1, row), col]);
        else if (act === "below") changeTable(view, (row) => ({ kind: "insertRow", row: row + 1 }), (row, col) => [row + 1, col]);
        else if (act === "delRow") changeTable(view, (row) => ({ kind: "deleteRow", row }), (row, col, rows) => [Math.min(row, rows), col]);
        else if (act === "left") changeTable(view, (_r, col) => ({ kind: "insertCol", col }), (_r, col) => [0, col]);
        else if (act === "right") changeTable(view, (_r, col) => ({ kind: "insertCol", col: col + 1 }), (_r, col) => [0, col + 1]);
        else if (act === "delCol") changeTable(view, (_r, col) => ({ kind: "deleteCol", col }), (row, col, _n, cols) => [row, Math.min(col, cols - 1)]);
        else if (act === "raw") {
          const line = first(); // 確定すると表は描き直される
          finishCell(view);
          view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, userEvent: "select.pointer" });
          view.focus();
        }
        return;
      }
      if (target.closest(".cm-table-plan")) {
        st.schedule = !st.schedule;
        render();
        view.requestMeasure();
        return;
      }
      if (st.schedule && target.closest(".cm-schedule")) {
        // 行を押したら表に戻り、その作業の開始日を直せるようにする。何もない所は横のスクロールのために空けておく
        const row = target.closest<HTMLElement>("[data-row]");
        if (!row) return;
        st.schedule = false;
        render();
        view.requestMeasure();
        if (editable) openCell(view, lineOf(Number(row.dataset.row)), plan!.start);
        return;
      }
      const headEdit = target.closest<HTMLElement>(".cm-th-edit")?.closest<HTMLElement>("th");
      if (headEdit) {
        openCell(view, first(), Number(headEdit.dataset.c));
        return;
      }
      if (target.closest(".cm-table-filter-btn")) {
        st.filterOpen = true;
        render();
        input.focus();
        return;
      }
      const exp = target.closest<HTMLElement>(".cm-table-export");
      if (exp) {
        // 表示中（絞り込み・並べ替え後）の行を書き出す
        const data = [header.map((h) => h.text), ...visible().map((r) => r.cells)];
        const env = view.state.facet(editorEnv);
        const base = (env?.title() || "表").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
        void import("../lib/tableExport").then((m) => {
          if (exp.dataset.fmt === "csv") m.downloadBlob(new Blob([m.toCsv(data)], { type: "text/csv;charset=utf-8" }), `${base}.csv`);
          else m.downloadBlob(new Blob([m.toXlsx(data, base) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${base}.xlsx`);
        });
        return;
      }
      if (target.closest(".cm-table-reset")) {
        st.sort = null;
        st.filter = "";
        st.filterOpen = false;
        input.value = "";
        render();
        return;
      }
      const th = target.closest<HTMLElement>("th[data-col]");
      if (th) {
        // 昇順 → 降順 → 元の並び
        const col = Number(th.dataset.col);
        st.sort = st.sort?.col !== col ? { col, dir: 1 } : st.sort.dir === 1 ? { col, dir: -1 } : null;
        render();
        return;
      }
      const agg = target.closest<HTMLElement>("[data-agg]");
      if (agg) {
        const j = Number(agg.dataset.agg);
        st.agg[j] = AGG_ORDER[(AGG_ORDER.indexOf(aggOf(j)) + 1) % AGG_ORDER.length];
        render();
        return;
      }
      if (target.closest("[data-row-agg]")) {
        st.rowAgg = AGG_ORDER[(AGG_ORDER.indexOf(st.rowAgg) + 1) % AGG_ORDER.length];
        render();
        return;
      }
      if (target.closest(".cm-table-tools, tfoot")) return;
      const cell = target.closest<HTMLElement>("[data-r]");
      if (!editable) {
        view.dispatch({ selection: { anchor: tableFrom(wrap) }, userEvent: "select.pointer" });
        view.focus();
      } else if (cell) openCell(view, lineOf(Number(cell.dataset.r)), Number(cell.dataset.c));
      else if (isEditingCell(view)) finishCell(view);
    };
    return wrap;
  }
  /** リンクのクリックだけは本文と同じ処理（index.ts の linkClicks）に任せる */
  ignoreEvent(e: Event) {
    return !(e.type === "mousedown" && (e.target as Element).closest?.("a.cm-link"));
  }
}

// ---------- Mermaid ----------

let mermaidP: Promise<typeof import("mermaid").default> | null = null;
const svgCache = new Map<string, string>();
let mermaidSeq = 0;
function loadMermaid() {
  if (!mermaidP) {
    // 初回だけ遅延読み込み（本体は大きいので、使うページでしか読まない）
    const load: Promise<typeof import("mermaid").default> =
      import.meta.env.VITE_DEMO === "1"
        ? // デモ版は1ファイルに収めるため、Mermaid だけ CDN から読む
          new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js";
            s.onload = () => resolve((window as unknown as { mermaid: typeof import("mermaid").default }).mermaid);
            s.onerror = reject;
            document.head.appendChild(s);
          })
        : import("mermaid").then((m) => m.default);
    mermaidP = load;
    load.catch(() => (mermaidP = null)); // つながらなかっただけなら、次に描く時にもう一度読む
  }
  return mermaidP;
}

const svgKey = (theme: Theme, code: string) => `${theme}\n${code}`;
/** 配色の指定は Mermaid 全体の設定なので、1枚ずつ順に描いて混ざらないようにする */
let drawing: Promise<unknown> = Promise.resolve();
function drawMermaid(theme: Theme, code: string): Promise<string> {
  const run = drawing.then(async () => {
    const cached = svgCache.get(svgKey(theme, code));
    if (cached) return cached;
    // 枠の大きさは文字の幅から決まるので、フォントが替わる前に測らせない
    const [m] = await Promise.all([loadMermaid(), fontReady(code)]);
    m.initialize({ startOnLoad: false, securityLevel: "strict", theme: theme === "dark" ? "dark" : "default", fontFamily: "inherit" });
    const { svg } = await m.render(`mmd-${++mermaidSeq}`, code);
    svgCache.set(svgKey(theme, code), svg);
    return svg;
  });
  drawing = run.catch(() => {});
  return run;
}
/** 表示中の図 → 配色の切り替えを聞くのをやめる関数 */
const mermaidStop = new WeakMap<HTMLElement, () => void>();

class MermaidWidget extends WidgetType {
  constructor(readonly code: string, readonly from: number, readonly marks = "") {
    super();
  }
  eq(o: MermaidWidget) {
    return o.code === this.code && o.marks === this.marks;
  }
  get estimatedHeight() {
    return svgCache.has(svgKey(getTheme(), this.code)) ? -1 : 120;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-mermaid" + markClass(this.marks);
    const draw = () => {
      const theme = getTheme();
      const show = (svg: string) => {
        el.classList.remove("is-loading", "is-error", "is-drawing");
        el.innerHTML = svg;
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "cm-image-edit";
        edit.textContent = "編集";
        edit.title = "図の Markdown を編集";
        el.append(edit);
      };
      const cached = svgCache.get(svgKey(theme, this.code));
      if (cached) return show(cached);
      // 配色を切り替えた時は、新しい図ができるまで前の図を出しておく
      el.classList.add("is-drawing");
      if (!el.firstElementChild) {
        el.classList.add("is-loading");
        el.textContent = "図を描画中…";
      }
      drawMermaid(theme, this.code)
        .then((svg) => {
          if (theme !== getTheme()) return; // 描いている間に切り替わった（新しい配色の分が別に描かれる）
          show(svg);
          view.requestMeasure();
        })
        .catch((err) => {
          el.classList.remove("is-loading", "is-drawing");
          el.classList.add("is-error");
          el.textContent = err instanceof Event ? "図の描画部品を読み込めませんでした（オフライン？）" : "Mermaid の記述に誤りがあります: " + String(err?.message ?? err).split("\n")[0];
          document.querySelectorAll(`[id^="dmmd-"]`).forEach((n) => n.remove());
        });
    };
    draw();
    mermaidStop.set(el, onThemeChange(draw));
    // クリックは拡大。Markdown の編集は右上のボタンから。描けなかった図は、直せるようにクリックで編集に入る
    el.onmousedown = (e) => e.button === 0 && e.preventDefault();
    el.onclick = (e) => {
      const svg = (e.target as Element).closest(".cm-image-edit") ? null : el.querySelector("svg");
      if (svg) return view.state.facet(editorEnv).openDiagram(svg.outerHTML);
      view.dispatch({ selection: { anchor: view.posAtDOM(el) + 1 }, userEvent: "select.pointer" });
      view.focus();
    };
    return el;
  }
  destroy(dom: HTMLElement) {
    mermaidStop.get(dom)?.();
  }
  ignoreEvent() {
    return true;
  }
}

// ---------- まとめ ----------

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
  tree.iterate({
    from: body,
    enter: (node) => {
      if (node.name === "Table") {
        const header = splitRow(doc.lineAt(node.from).text).join("|");
        const nth = sameHeader.get(header) ?? 0;
        sameHeader.set(header, nth + 1);
        const from = doc.lineAt(node.from).from;
        const to = doc.lineAt(node.to).to;
        if (isCollapsed(from)) return false;
        if (!inside(from, to)) out.push(Decoration.replace({ widget: new TableWidget(doc.sliceString(from, to), from, to, marksIn(state, from, to), `${header}#${nth}`), block: true }).range(from, to));
        return false;
      }
      if (node.name === "FencedCode") {
        const info = node.node.getChild("CodeInfo");
        if (!info || doc.sliceString(info.from, info.to).trim().toLowerCase() !== "mermaid") return false;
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
  return { deco: Decoration.set(out, true), atomic: Decoration.set(atomic, true), toggles };
}

export const blocksField = StateField.define<Blocks>({
  create: compute,
  update(v, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setToggle) || e.is(loadToggleState) || e.is(hideRaw)) || tr.startState.field(marksField) !== tr.state.field(marksField) || tr.startState.field(cursorPlaced) !== tr.state.field(cursorPlaced) || syntaxTree(tr.startState) !== syntaxTree(tr.state)) return compute(tr.state);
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

/** 表の中で Tab: 列幅を揃えて次のセルへ */
function tableTab(dir: 1 | -1) {
  return (view: EditorView) => {
    const { state } = view;
    const head = state.selection.main.head;
    let table: { from: number; to: number } | null = null;
    syntaxTree(state).iterate({
      from: head,
      to: head,
      enter: (n) => {
        if (n.name === "Table") table = { from: state.doc.lineAt(n.from).from, to: state.doc.lineAt(n.to).to };
      },
    });
    if (!table) return false;
    const { from, to } = table as { from: number; to: number };
    const text = state.doc.sliceString(from, to);
    if (/^\s*>/.test(text)) return false; // 引用の中の表は、行頭の > まで表の一部として崩してしまう
    const formatted = formatTable(text);
    // 今のセル番号を数えてから整形し、整形後の次のセルへ移る
    const before = state.doc.sliceString(from, head);
    const lineIdx = before.split("\n").length - 1;
    const colIdx = (before.split("\n").pop()!.replace(/\\\|/g, "").match(/\|/g) ?? []).length - 1;
    const lines = formatted.split("\n");
    let target = { line: lineIdx, col: colIdx + dir };
    const cols = splitRow(lines[0]).length;
    if (target.col >= cols) target = { line: target.line + 1, col: 0 };
    if (target.col < 0) target = { line: target.line - 1, col: cols - 1 };
    if (target.line === 1) target.line += dir; // 区切り行は飛ばす
    let insert = formatted;
    if (target.line >= lines.length) {
      insert = formatted + "\n" + /^\s*/.exec(formatted)![0] + "| " + Array(cols).fill("   ").join(" | ") + " |";
    }
    const newLines = insert.split("\n");
    const tl = Math.max(0, Math.min(target.line, newLines.length - 1));
    let offset = newLines.slice(0, tl).reduce((n, l) => n + l.length + 1, 0);
    const row = newLines[tl];
    let pipes = -1;
    for (let i = 0; i < row.length; i++) {
      if (row[i] === "|" && row[i - 1] !== "\\") pipes++;
      if (pipes === target.col) {
        offset += i + 2;
        break;
      }
    }
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + Math.min(offset, insert.length) } });
    return true;
  };
}

export const blocks = [
  tableEditing,
  marksField,
  toggleOpen,
  cursorPlaced,
  blocksField,
  keymap.of([
    { key: "Mod-Enter", run: toggleAtCursor },
    { key: "Tab", run: tableTab(1) },
    { key: "Shift-Tab", run: tableTab(-1) },
  ]),
];
