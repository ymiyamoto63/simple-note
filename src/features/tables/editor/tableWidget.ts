import type { Text } from "@codemirror/state";
import { type EditorView, WidgetType } from "@codemirror/view";
import { editorEnv } from "../../../editor/env";
import { readMarks } from "../../../editor/marks";
import { downloadBlob } from "../../../kit/download";
import { isImeKey } from "../../../kit/ime";
import { isNumberColumn, readSchedule, scheduleColumns } from "../../schedule/domain/schedule";
import { drawSchedule } from "../../schedule/editor/scheduleView";
import { markTerms } from "../../glossary/editor/terms";
import { splitRow } from "../domain/table";
import { AGG_LABEL, AGG_ORDER, type AggKind, aggregate, aggregateAcross, columnInfo, filterRows, formatNum, parseFilter, sortRows } from "../domain/tableView";
import { changeTable, finishCell, isEditingCell, openCell, placeTable, tableFrom } from "./tableEdit";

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

export class TableWidget extends WidgetType {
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
          markTerms(td, view);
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
        void import("../domain/tableExport").then((m) => {
          if (exp.dataset.fmt === "csv") downloadBlob(new Blob([m.toCsv(data)], { type: "text/csv;charset=utf-8" }), `${base}.csv`);
          else downloadBlob(new Blob([m.toXlsx(data, base) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${base}.xlsx`);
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
