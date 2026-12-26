import { undo } from "@codemirror/commands";
import type { Text } from "@codemirror/state";
import { type EditorView, WidgetType } from "@codemirror/view";
import { editorEnv, type TotalPart } from "../../../editor/env";
import { dayKey } from "../../../note/calendar";
import { readMarks } from "../../../editor/marks";
import { downloadBlob } from "../../../kit/download";
import { imageName, imageWidth } from "../../../note/imageSize";
import { escapeHtml } from "../../../note/html";
import { isImeKey } from "../../../kit/ime";
import { toast } from "../../../kit/toast";
import { autoColumns, basisOf, evmColumns, type EvmRow, type Issue, readEvm, round2, totalOf } from "../../evm/domain/evm";
import { hasRates } from "../../evm/domain/rates";
import { evmTables, loggedRows, payOf, sheetOwner, workItems } from "../../evm/domain/timesheet";
import { judgeColumns, type Judged } from "../../evm/domain/judge";
import { pointsOf, recordChange, recordColumns } from "../../evm/domain/record";
import { amount, calcCells, calcExport, calcExportHeads, calcHeads, basisInput, drawBand, loggedText, updateBand } from "../../evm/editor/evmView";
import { payCell, payHead, payNote } from "../../evm/editor/payView";
import { pastRows } from "../../evm/domain/past";
import { forecast } from "../../evm/domain/forecast";
import { drawTrend } from "../../evm/editor/trendView";
import { isNumberColumn, readSchedule, scheduleColumns } from "../../schedule/domain/schedule";
import { drawSchedule } from "../../schedule/editor/scheduleView";
import { markTerms } from "../../glossary/editor/terms";
import { cellToText, setCell, splitRow } from "../domain/table";
import { AGG_LABEL, AGG_ORDER, type AggKind, aggregate, aggregateAcross, columnInfo, filterRows, formatNum, nextAgg, parseFilter, sortRows } from "../domain/tableView";
import { dropRange, extendTo, listenRange, trackDrag } from "./tableRange";
import { changeTable, finishCell, isEditingCell, lockColumn, openCell, placeTable, tableFrom } from "./tableEdit";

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

function inlineHtml(s: string) {
  // コードの中の * などは飾りとして読まないよう、先によけておく
  const codes: string[] = [];
  const images: string[] = [];
  return escapeHtml(s.replace(/\\\|/g, "|"))
    .replace(/&lt;br\s*\/?&gt;/gi, "<br>")
    .replace(/`([^`]+)`/g, (_m, c: string) => `\u0000${codes.push(c) - 1}\u0000`)
    .replace(/!\[([^\]]*)\]\(((?:https?:|blob:|\/)[^)\s]+)\)/g, (_m, alt: string, u: string) => {
      const width = imageWidth(alt);
      return `\u0001${images.push(`<img referrerpolicy="no-referrer" loading="lazy" src="${u}" alt="${imageName(alt)}"${width ? ` width="${width}"` : ""}>`) - 1}\u0001`;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/(?<![\w=])==(?![\s=])([^=]+?)(?<!\s)==(?![\w=])/g, "<mark>$1</mark>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t, u) => (/^(https?:|\/|attachments\/)/.test(u) ? `<a class="cm-link" data-href="${u}">${t}</a>` : t))
    .replace(/\u0001(\d+)\u0001/g, (_m, i) => images[Number(i)] ?? "")
    .replace(/\u0000(\d+)\u0000/g, (_m, i) => `<code>${codes[Number(i)] ?? ""}</code>`);
}

/**
 * 表の見え方（並べ替え・絞り込み・集計の種類）。本文には書かず、開いている間だけ覚える。
 * 編集して描き直しても同じ見え方を保つよう、見出しと「同じ見出しの何個目か」で見分ける。
 */
type TableViewState = { sort: { col: number; dir: 1 | -1 } | null; filter: string; agg: Record<number, AggKind>; rowAgg: AggKind; filterOpen: boolean; schedule: boolean; scroll: number | null; money: boolean; /** 推移のグラフに予測の線を出すか */ ahead: boolean; detail: boolean; terms: boolean; /** 選んだ基準日。選んでいなければ、本文の「基準日：」か今日 */ basis: Date | null; /** 閉じているまとめの行 */ folded: Set<string> };
const tableViews = new WeakMap<EditorView, Map<string, TableViewState>>();
function viewStateFor(view: EditorView, key: string): TableViewState {
  let m = tableViews.get(view);
  if (!m) tableViews.set(view, (m = new Map()));
  let st = m.get(key);
  if (!st) m.set(key, (st = { sort: null, filter: "", agg: {}, rowAgg: "sum", filterOpen: false, schedule: false, scroll: null, money: false, ahead: true, detail: false, terms: false, basis: null, folded: new Set() }));
  return st;
}

const EDIT_ACTIONS = [
  ["above", "上に行", "上に行を追加"],
  ["below", "下に行", "下に行を追加"],
  ["delRow", "行を削除", "この行を削除"],
  ["rowUp", "行↑", "この行を上へ（Alt+↑）"],
  ["rowDown", "行↓", "この行を下へ（Alt+↓）"],
  ["left", "左に列", "左に列を追加"],
  ["right", "右に列", "右に列を追加"],
  ["delCol", "列を削除", "この列を削除"],
  ["colLeft", "列←", "この列を左へ"],
  ["colRight", "列→", "この列を右へ"],
  ["raw", "Markdown", "表を Markdown のまま編集"],
] as const;
/** 消せる集計。右端の列（行ごと）と、下の行（列ごと） */
const TOTALS: TotalPart[] = ["column", "row"];
/** 描いた工数管理表 → 数字を出し直す */
const again = new WeakMap<Element, () => void>();
/** 単価表や実績表が変わった時に、工数管理表の数字と、実績表の金額を出し直す */
export const refreshEvm = (view: EditorView) => view.contentDOM.querySelectorAll(".cm-table-wrap.is-evm, .cm-table-wrap.is-pay, .cm-table-wrap.is-record").forEach((e) => again.get(e)?.());
/** 描いた表 → 元のウィジェット */
const drawn = new WeakMap<HTMLElement, TableWidget>();
const CHEVRON = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
const CROSS = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
const PENCIL = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>`;

const judgedKey = (j: Judged | null) => j && JSON.stringify([j.day, [...j.items]]);

/**
 * 横に長い表で、何の行かが分かる列（作業名など。番号の列はその次）を左に残す。続きのある側は端を薄くする。
 * 残す列だけで画面の半分を超える時は、ほかの列が見えなくなるので残さない
 */
function keepName(wrap: HTMLElement, grid: HTMLElement, table: HTMLTableElement, col: number) {
  // 狭い画面で、ほかの列の場所を残すために幅を抑える（styles.css）
  if ((table.rows[0]?.cells.length ?? 0) >= 4) wrap.classList.add(`names-${col}`);
  const check = () => {
    if (!grid.clientWidth) return;
    const name = table.querySelector<HTMLElement>(`thead [data-c="${col}"]`);
    const room = grid.clientWidth;
    const width = name?.offsetWidth ?? 0;
    const long = table.offsetWidth > room + 1;
    const keep = long && col < 3 && width <= room * 0.55;
    for (let i = 0; i < 3; i++) wrap.classList.toggle(`keeps-${i}`, keep && i === col);
    grid.style.scrollPaddingLeft = keep ? `${width}px` : "";
    wrap.classList.toggle("is-scrolled", keep && !!name && grid.scrollLeft > (table.rows[0]?.cells[0] === name ? 0 : (table.rows[0]?.cells[0]?.offsetWidth ?? 0)));
    wrap.classList.toggle("has-more", long && grid.scrollLeft + room < table.offsetWidth - 1);
  };
  grid.addEventListener("scroll", check, { passive: true });
  const size = new ResizeObserver(check);
  size.observe(grid);
  size.observe(table);
}

export class TableWidget extends WidgetType {
  constructor(readonly source: string, readonly from: number, readonly to: number, readonly marks = "", readonly key = "", /** 工数管理表の基準日として書いてある文字 */ readonly basis: string | null = null, readonly judged: Judged | null = null, /** 推移の記録のもとになる、工数管理表の元の文字 */ readonly plan: string | null = null) {
    super();
  }
  eq(o: TableWidget) {
    return o.source === this.source && o.key === this.key && o.from === this.from && o.marks === this.marks && o.basis === this.basis && o.plan === this.plan && judgedKey(o.judged) === judgedKey(this.judged);
  }
  /** 表より上が変わって位置だけずれた時は、描き直さない（編集中のセルや絞り込みの入力を保つ） */
  updateDOM(dom: HTMLElement, view: EditorView) {
    const w = drawn.get(dom);
    if (w) this.keepHidden(w, view);
    if (w?.source !== this.source || w.key !== this.key || w.marks !== this.marks || w.basis !== this.basis || w.plan !== this.plan || judgedKey(w.judged) !== judgedKey(this.judged)) return false;
    drawn.set(dom, this);
    placeTable(dom, this.from, this.source);
    return true;
  }
  /** 見出しや列を変えても、同じ場所の表なら、消した集計は消したままにする */
  private keepHidden(old: TableWidget, view: EditorView) {
    const totals = view.state.facet(editorEnv)?.totals;
    if (!totals || old.from !== this.from || old.key === this.key) return;
    for (const part of TOTALS) if (totals.isHidden(old.key, part)) totals.setHidden(this.key, part, true);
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
    const evm = evmColumns(header.map((h) => h.text));
    const record = recordColumns(header.map((h) => h.text));
    // 工数管理表と推移の記録では、計画と実績や、日ごとの累計を足しても意味が無い。実績表は数の列が時間だけ
    const env = view.state.facet(editorEnv);
    /** 実績表の、時間 × 単価の金額。本文には書かず、表の右に足して見せる */
    const readPay = () => {
      const who = env && sheetOwner(env.title());
      const pay = who ? payOf(this.source, who, env.rates()) : null;
      return who && pay ? { who, ...pay } : null;
    };
    let pay = readPay();
    const isJudge = !!judgeColumns(header.map((h) => h.text));
    const hasNumeric = numericCols.length > 0 && !evm && !record && !pay && !isJudge;
    // 印の付いた行・セルを探す（位置は本文の文字位置）
    const found = readMarks(this.marks);
    const lineHas = (cells: Cell[], list: number[]) => {
      const line = cells[0] && view.state.doc.lineAt(cells[0].pos);
      return !!line && list.some((p) => p + this.from >= line.from && p + this.from <= line.to);
    };
    const rowClass = (cells: Cell[]) => [lineHas(cells, found.changed) && "is-changed", lineHas(cells, found.removed) && "is-removed-here"].filter(Boolean).join(" ");
    const isHit = (c?: Cell) => !!c && found.hits.some((p) => p + this.from >= c.pos && p + this.from < c.pos + c.text.length);
    const st = viewStateFor(view, this.key);
    const totals = env?.totals;
    const hides = (part: TotalPart) => !!totals?.isHidden(this.key, part);
    const hasFoot = infos.some((i) => i.numeric) && body.length > 1 && !evm && !record && !isJudge;

    // 並べ替えなどで後から描き直す時には、表の位置がずれていることがある。印は今のうちに決めておく
    const looks = new Map(body.map((r) => [r, { row: rowClass(r.src), hits: r.src.map(isHit) }]));

    const wrap = document.createElement("div");
    wrap.className = evm ? "cm-table-wrap is-evm" : pay ? "cm-table-wrap is-pay" : record ? "cm-table-wrap is-record" : "cm-table-wrap";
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
    const totalsBtn = document.createElement("button");
    totalsBtn.type = "button";
    totalsBtn.dataset.act = "showTotals";
    totalsBtn.textContent = "集計を戻す";
    totalsBtn.title = "消した集計を、もう一度出す";
    tools.append(filterBtn, input, count, reset, totalsBtn, spacer, csvBtn, xlsxBtn);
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

    /** 集計の列・行を消すボタン */
    const hider = (part: TotalPart) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cm-agg-hide";
      b.dataset.act = "hideTotal";
      b.dataset.part = part;
      b.title = part === "column" ? "集計の列を消す" : "集計の行を消す";
      b.setAttribute("aria-label", b.title);
      b.innerHTML = CROSS;
      return b;
    };

    // 実績工数は各人の実績表から出すので、表には入れさせない
    if (evm) lockColumn(wrap, evm.actual);
    const basisNow = () => (st.basis ? { day: st.basis, bad: false } : basisOf(this.basis));
    let basis = basisNow();
    const readRows = () => {
      if (!evm || !env) return null;
      basis = basisNow();
      const [rates, sheets] = [env.rates(), env.timesheets()];
      // 実績表の時間は作業の名前で付くので、同じページのほかの工数管理表も見て決める
      const { doc } = view.state;
      const tables = evmTables(doc.toString());
      const nth = tables.findIndex((t) => t.line === doc.lineAt(tableFrom(wrap)).number - 1);
      const { rows: logged, lost } = loggedRows(workItems(tables), sheets.byTarget.get(env.pageId) ?? [], nth, basis.day);
      // 過ぎた基準日なら、進捗はその日の終わりの本文から
      const past = basis.day < basisOf(null).day ? env.pastBody(basis.day) : null;
      const was = past?.state === "ok" ? pastRows(tables, nth, past.body, rates) : null;
      const rows = readEvm(was?.rows ?? body.map((r) => r.src.map((c) => c.text)), evm, basis.day, rates, undefined, logged);
      // 並べ替え・絞り込み・書き出しにも、集めた実績・引き継いだ担当・まとめの行の合計を使う
      body.forEach((r, i) => {
        r.cells = r.src.map((c) => c.text);
        const row = rows[i];
        if (!row) return;
        const set = (c: number, text: string) => {
          if (c < 0) return;
          while (r.cells.length <= c) r.cells.push("");
          r.cells[c] = text;
        };
        if (was?.found.has(i)) for (const j of [evm.progress, evm.actual]) set(j, cellToText(was.rows[i]?.[j] ?? ""));
        if (row.whoFrom) set(evm.who, row.who);
        if (row.logged) set(evm.actual, String(round2(row.effort.ac)));
        if (row.group) for (const j of autoColumns(evm)) set(j, autoText(row, j));
      });
      infos[evm.actual] = columnInfo(body.map((r) => r.cells), evm.actual);
      const names = new Map<string, number>();
      if (nth === 0) for (const e of lost) names.set(e.label, (names.get(e.label) ?? 0) + e.hours);
      return { rates, rows, past: past && { state: past.state, missing: was?.missing ?? [] }, was, lost: [...names].map(([label, hours]) => ({ label, hours })), unread: sheets.sheets.filter((s) => s.bad).map((s) => s.who) };
    };
    /** まとめの行に、下の作業から出す値。無ければ空 */
    const autoText = (row: EvmRow, j: number) => {
      const { group: g, effort } = row;
      if (!evm || !g) return "";
      if (j === evm.plan) return String(round2(effort.bac));
      if (j === evm.actual) return String(round2(effort.ac));
      if (j === evm.progress) return effort.bac ? percent(effort) : "";
      const d = j === evm.start ? g.start : j === evm.end ? g.end : j === evm.doneStart ? g.doneStart : g.doneEnd;
      return d ? dayKey(d) : "";
    };
    const percent = (s: { ev: number; bac: number }) => (s.bac ? `${Math.round((s.ev / s.bac) * 100)}%` : "—");
    let costs = readRows();
    /** 工数管理表の1行。まとめる行は、下の作業の合計 */
    const costOf = (r: (typeof body)[number]) => {
      const c = costs?.rows[body.indexOf(r)];
      return c?.kind ? { kind: c.kind, logged: c.logged, effort: c.effort, sums: st.money ? c.money : c.effort } : null;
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
    keepName(wrap, grid, table, evm ? evm.name : isNumberColumn(header[0]?.text ?? "") && ncol > 1 ? 1 : 0);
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
    const auto = new Set(evm ? autoColumns(evm) : []);
    const foldKey = (i: number) => (evm ? `${body[i]?.src[evm.no]?.text ?? ""}\n${body[i]?.src[evm.name]?.text ?? ""}` : "");
    /** 並べ替えや絞り込みの間は、行の親子が崩れるので、字下げも折りたたみもしない */
    const isTree = () => !!costs && !st.sort && !st.filter;
    /** 工数管理表のセルの見せ方。まとめの行は帯にして、入れない所には下の作業から出した値を薄く出す */
    const drawEvmCell = (td: HTMLElement, i: number, j: number, text: string) => {
      const row = costs?.rows[i];
      if (!evm || !row) return;
      const written = text.trim();
      if (j === evm.name) {
        td.classList.add("is-name");
        if (isTree()) td.style.setProperty("--depth", String(Math.min(row.parents.length, 4)));
        if (!row.group) return;
        if (isTree()) {
          const open = !st.folded.has(foldKey(i));
          const b = document.createElement("button");
          b.type = "button";
          b.className = "cm-fold";
          b.dataset.act = "fold";
          b.dataset.group = String(i);
          b.title = open ? "下の作業を隠す" : "下の作業を出す";
          b.setAttribute("aria-label", `${row.name}：${b.title}`);
          b.setAttribute("aria-expanded", String(open));
          b.innerHTML = CHEVRON;
          td.prepend(b);
        }
        const n = document.createElement("span");
        n.className = "cm-group-count";
        n.textContent = `${row.group.count}件`;
        td.append(n);
      } else if (j === evm.who && !written && row.whoFrom) {
        td.innerHTML = inlineHtml(row.who);
        td.classList.add("is-auto");
        td.title = `「${row.whoFrom}」の担当を引き継いでいます。入れると、この行だけ変わります`;
      } else if (row.group && auto.has(j)) {
        td.textContent = j === evm.plan || j === evm.actual ? amount(j === evm.plan ? row.effort.bac : row.effort.ac, false) : autoText(row, j);
        td.classList.add("is-auto");
        td.title = "下の作業から自動で出しています";
        if (written && j === evm.actual) td.title += `。書いてある「${written}」は使っていません`;
        else if (written) {
          td.classList.add("is-unused");
          td.textContent ||= "—"; // 押す所が分かるように
          td.title += `。書いてある「${written}」は使っていません。押すと消せます`;
        } else td.dataset.auto = "";
      } else if (j === evm.progress && costs?.was?.found.has(i)) {
        const then = (body[i]?.cells[j] ?? "").trim();
        if (then === written) return;
        // 計算に使った値を出し、直すのは今の値だと分かるように添える
        td.textContent = then || "—";
        const now = document.createElement("small");
        now.className = "cm-past-now";
        now.textContent = `今は ${written || "空"}`;
        td.append(now);
        td.title = `${dayKey(basis.day)} の時点の値です。押すと、今の値を直せます`;
      }
    };
    /** 「設計に作業を足す」の行。まとめの行の、最後の作業の下に出す */
    const addRows = (i: number) =>
      (costs?.rows ?? []).flatMap((g, k) => {
        if (g.group?.add?.row !== i || st.folded.has(foldKey(k))) return [];
        const tr = document.createElement("tr");
        tr.className = "cm-under-add";
        const td = document.createElement("td");
        td.colSpan = ncol + calcHeads(st.money).length;
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.act = "addUnder";
        b.dataset.group = String(k);
        b.textContent = `＋ ${g.name}に作業を足す`;
        b.style.setProperty("--depth", String(Math.min(g.parents.length + 1, 4)));
        td.append(b);
        tr.append(td);
        return [tr];
      });
    const render = () => {
      const shown = visible();
      const across = hasNumeric && !hides("column");
      tbody.textContent = "";
      for (const r of shown) {
        const tr = document.createElement("tr");
        const look = looks.get(r);
        const cost = costOf(r);
        const at = body.indexOf(r);
        // 閉じていても、ページ内検索に当たった行は出す
        if (isTree() && costs?.rows[at]?.parents.some((p) => st.folded.has(foldKey(p))) && !look?.hits.some(Boolean)) continue;
        tr.className = [look?.row, cost?.kind === "group" && "is-group"].filter(Boolean).join(" ");
        for (let j = 0; j < ncol; j++) {
          const c = r.src[j];
          const td = document.createElement("td");
          if (look?.hits[j]) td.className = "is-hit";
          td.innerHTML = inlineHtml(c?.text ?? "");
          td.style.textAlign = aligns[j] ?? (infos[j]?.numeric ? "right" : "left");
          td.dataset.r = String(at + 1);
          td.dataset.c = String(j);
          markTerms(td, view);
          drawEvmCell(td, at, j, c?.text ?? "");
          if (j === evm?.actual) {
            td.dataset.auto = "";
            if (cost?.kind === "task") {
              td.classList.add("is-calc");
              if (costs?.was?.found.has(at)) td.textContent = (r.cells[j] ?? "").trim();
              td.textContent ||= "—";
              td.title = "各人が「自分の実績を入れる」から入れた時間の合計が出ます";
            }
          }
          if (j === evm?.actual && cost?.logged) {
            td.classList.add("is-logged");
            td.textContent = amount(cost.effort.ac, false);
            td.title = loggedText(cost.logged);
          }
          tr.appendChild(td);
        }
        if (costs) tr.append(...(cost ? calcCells(cost.sums, st.money) : calcHeads(st.money).map(() => document.createElement("td"))));
        if (pay) tr.append(payCell(pay.rows.get(at), r.cells.some((c) => c.trim())));
        if (across) {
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
        if (editable && isTree()) tbody.append(...addRows(at));
      }
      htr.querySelectorAll<HTMLElement>("th[data-col]").forEach((th, j) => {
        const dir = st.sort?.col === j ? st.sort.dir : 0;
        th.classList.toggle("is-sorted", dir !== 0);
        th.querySelector(".cm-sort-mark")?.replaceChildren(dir === 1 ? " ▲" : dir ? " ▼" : "");
      });
      const acrossHead = htr.querySelector<HTMLElement>("th[data-row-agg]");
      if (acrossHead) {
        acrossHead.hidden = !across;
        acrossHead.replaceChildren(`行集計: ${AGG_LABEL[st.rowAgg]}`, ...(totals ? [hider("column")] : []));
      }
      totalsBtn.hidden = !((hasNumeric && hides("column")) || (hasFoot && hides("row")));
      // 集計行: 数の列ごとに表示中の行を集計する
      tfoot.textContent = "";
      htr.querySelectorAll(".is-calc").forEach((th) => th.remove());
      if (costs) htr.append(...calcHeads(st.money));
      if (pay) htr.append(payHead());
      const total = costs && shownCosts(shown);
      if (record) {
        /* 日ごとの累計なので、足さない */
      } else if (evm && total) {
        const tr = document.createElement("tr");
        infos.forEach((_info, j) => {
          const td = document.createElement("td");
          td.style.textAlign = aligns[j] ?? "left";
          if (j === evm.name) td.textContent = "合計";
          else if (j === evm.plan) td.textContent = amount(total.effort.bac, false);
          else if (j === evm.actual) td.textContent = amount(total.effort.ac, false);
          else if (j === evm.progress) td.textContent = percent(total.effort);
          tr.append(td);
        });
        tr.append(...calcCells(st.money ? total.money : total.effort, st.money));
        tfoot.append(tr);
      } else if (hasFoot && !hides("row")) {
        const tr = document.createElement("tr");
        const cells = shown.map((r) => r.cells);
        for (const [j, info] of infos.entries()) {
          const td = document.createElement("td");
          td.style.textAlign = info.numeric ? "right" : "left";
          if (info.numeric) {
            const kind = aggOf(j);
            const v = aggregate(cells, j, kind);
            td.dataset.agg = String(j);
            td.title = `クリックで ${AGG_ORDER.map((k) => AGG_LABEL[k]).join("→")}`;
            td.innerHTML = `<span class="cm-agg-label">${AGG_LABEL[kind]}</span> ${v === null ? "—" : escapeHtml(formatNum(v, info, kind))}`;
          }
          tr.appendChild(td);
        }
        if (across) tr.appendChild(document.createElement("td"));
        if (pay) tr.append(payCell(pay.yen === null ? undefined : shown.reduce((sum, r) => sum + (pay?.rows.get(body.indexOf(r)) ?? 0), 0), true, "合計"));
        if (totals) (tr.cells[infos.findIndex((i) => !i.numeric)] ?? tr.cells[0])?.append(hider("row"));
        tfoot.appendChild(tr);
      }
      const active = !!st.filter || !!st.sort;
      wrap.classList.toggle("is-active", active);
      wrap.classList.toggle("is-filtering", st.filterOpen || !!st.filter);
      count.textContent = st.filter ? `${shown.length} / ${body.length}行` : "";
      reset.hidden = !active;
      renderPlan(shown);
      renderEvm(shown);
    };
    const shownCosts = (shown: typeof body) => {
      const list = shown.flatMap((r) => costs?.rows[body.indexOf(r)] ?? []);
      return { list, effort: totalOf(list, false), money: totalOf(list, true) };
    };
    /** 工数管理表の指標の帯と、推移の記録のグラフ */
    let band: HTMLElement | null = null;
    const pickBasis = (day: Date | null) => {
      st.basis = day;
      costs = readRows();
      render();
      view.requestMeasure();
    };
    const basisBox = evm && basisInput(pickBasis);
    // 打ちかけのまま離れたら、今の基準日に戻す
    if (basisBox) basisBox.onblur = () => (basisBox.value = dayKey(basis.day));
    const renderEvm = (shown: typeof body) => {
      const old = band;
      band = null;
      if (evm && costs) {
        const { list, effort, money } = shownCosts(shown);
        const flags = { basis: basis.day, today: basisOf(null).day, basisBad: basis.bad, mixed: evm.mixed, unit: evm.unit, money: st.money, detail: st.detail, terms: st.terms, priced: hasRates(costs.rates), filtered: !!st.filter, canRecord: editable, past: costs.past, lost: costs.lost, unread: costs.unread, judged: this.judged };
        if (basisBox && document.activeElement !== basisBox) basisBox.value = dayKey(basis.day);
        const next = drawBand({ ...flags, rows: list, total: st.money ? money : effort }, old ? null : basisBox, (act) => {
          if (act === "today") {
            pickBasis(this.basis === null ? null : basisOf(null).day);
            if (basisBox) basisBox.value = dayKey(basis.day);
            return;
          }
          if (act === "clearUsed" || act === "clearUnused") return clearHand(act);
          if (act === "judge") {
            const moved = settle("[data-judge]");
            if (moved || !wrap.isConnected) return moved?.click();
            const { doc } = view.state;
            const line = doc.lineAt(tableFrom(wrap)).number - 1;
            return env?.copilot.start("judge", { nth: evmTables(doc.toString()).findIndex((t) => t.line === line), basis: st.basis });
          }
          if (act === "record") return recordNow();
          if (act === "log") {
            finishCell(view);
            return env?.navigate(`/timesheet#${env.pageId}`);
          }
          if (act === "detail") st.detail = !st.detail;
          else if (act === "terms") st.terms = !st.terms;
          else st.money = act === "money";
          render();
          view.requestMeasure();
        });
        if (old) {
          updateBand(old, next);
          band = old;
          return;
        }
        band = next;
      } else if (record) band = drawTrendBox(record);
      else if (pay) band = payNote(pay);
      old?.remove();
      if (band) (editable ? editTools : tools).after(band);
    };
    const drawTrendBox = (col: NonNullable<typeof record>) => {
      const cells = body.map((r) => r.cells);
      const box = document.createElement("div");
      if (pointsOf(cells, col, true).length) {
        const seg = document.createElement("div");
        seg.className = "seg";
        for (const money of [false, true]) {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = money ? "金額" : "工数";
          b.classList.toggle("is-on", money === st.money);
          b.setAttribute("aria-pressed", String(money === st.money));
          b.onclick = () => {
            st.money = money;
            render();
          };
          seg.append(b);
        }
        box.append(seg);
      } else st.money = false;
      box.className = "cm-trend-box";
      const points = pointsOf(cells, col, st.money);
      const last = points.at(-1);
      const book = this.plan === null ? undefined : evmTables(this.plan)[0];
      const next = last && env && book?.col.unit === col.unit ? forecast(readEvm(book.rows, book.col, last.day, env.rates()), last, st.money) : null;
      if (next && "points" in next) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "cm-trend-ahead";
        b.textContent = "予測";
        b.title = st.ahead ? "予測の線を隠す" : "予測の線を出す";
        b.classList.toggle("is-on", st.ahead);
        b.setAttribute("aria-pressed", String(st.ahead));
        b.onclick = () => {
          st.ahead = !st.ahead;
          render();
        };
        box.append(b);
      }
      box.append(drawTrend(points, st.money, col.unit, st.ahead ? next : null));
      return box;
    };
    /** 書きかけのセルを本文に入れる。それで表が描き直されたら、新しい表の同じ部品を返す */
    const settle = (selector: string): HTMLElement | null => {
      finishCell(view);
      if (wrap.isConnected) return null;
      const next = [...view.contentDOM.querySelectorAll<HTMLElement>(".cm-table-wrap")].find((w) => w !== wrap && drawn.get(w)?.key === this.key);
      return next?.querySelector<HTMLElement>(selector) ?? null;
    };
    /** 表に手で書いてある実績工数を消す。出している行のうち、知らせに挙げた行だけ */
    const clearHand = (act: "clearUsed" | "clearUnused") => {
      const moved = settle(`[data-clear="${act}"]`);
      if (moved || !wrap.isConnected) return moved?.click();
      const issue: Issue = act === "clearUsed" ? "handUsed" : "handActual";
      const { doc } = view.state;
      const first = doc.lineAt(tableFrom(wrap)).number;
      const changes = visible().flatMap((r) => {
        const i = body.indexOf(r);
        if (!evm || !costs?.rows[i]?.issues.includes(issue)) return [];
        const line = doc.line(first + i + 2);
        return [{ from: line.from, to: line.to, insert: setCell(line.text, evm.actual, "") }];
      });
      if (!changes.length) return;
      view.dispatch({ changes, userEvent: "input.table" });
      toastUndo(`手で書いてあった実績工数を消しました（${changes.length}行）`);
    };
    /** 今した書き換えを、そのまま戻せるお知らせ */
    const toastUndo = (text: string) => {
      const after = view.state.doc;
      toast(text, {
        label: "元に戻す",
        run: () => (view.state.doc.eq(after) ? undo(view) : toast("その後に本文が変わったので、ここからは戻せません。本文で Ctrl+Z を押してください")),
      });
    };
    /** 今の PV・EV・AC を、表の下の「推移の記録」に書く */
    const recordNow = () => {
      const moved = settle("[data-record]");
      if (moved || !wrap.isConnected) return moved?.click();
      if (!evm || !costs) return;
      const state = costs.past?.state;
      if (state === "loading" || state === "failed") return toast(state === "loading" ? "その日の進捗を取り出しています。少し待って、もう一度押してください" : "その日の進捗を取り出せないので、記録していません。つながってから、もう一度押してください");
      const { doc } = view.state;
      const all = shownCosts(body);
      const priced = hasRates(costs.rates);
      const known = priced && all.list.every((r) => r.kind !== "task" || r.money);
      const lines = doc.toString().split("\n");
      const c = recordChange(lines, doc.lineAt(tableFrom(wrap) + this.source.length).number - 1, { day: basis.day, unit: evm.unit, effort: all.effort, money: known ? all.money : null });
      const text = c.insert.join("\n");
      if (c.remove) {
        const line = doc.line(c.at + 1);
        view.dispatch({ changes: { from: line.from, to: line.to, insert: text }, userEvent: "input.table" });
      } else {
        const { to } = doc.line(c.at);
        view.dispatch({ changes: { from: to, insert: `\n${text}` }, userEvent: "input.table" });
      }
      toast(`${basis.day.getMonth() + 1}/${basis.day.getDate()} の値を${c.remove ? "書き直しました" : "記録しました"}${priced && !known ? "。単価の分からない行があるので、金額は空けています" : ""}`);
    };
    /** 予定表。表は隠すだけにして、同じ行を横棒で見せる */
    let chart: HTMLElement | null = null;
    const renderPlan = (shown: typeof body) => {
      chart?.remove();
      chart = null;
      const on = plan && st.schedule;
      wrap.classList.toggle("is-schedule", !!on);
      planBtn.textContent = on ? "表に戻る" : "予定表";
      planBtn.title = on ? "" : "開始と終了の列を、横棒の予定表で見る（本文は変わりません）";
      if (!on) return;
      const s = readSchedule(shown.map((r) => (costOf(r)?.kind === "group" ? r.cells.map((c, j) => (auto.has(j) ? "" : c)) : r.cells.map((c, j) => (j === evm?.progress ? (r.src[j]?.text ?? "") : c)))), plan);
      if (s) chart = drawSchedule(s);
      else {
        chart = document.createElement("div");
        chart.className = "cm-schedule is-empty";
        chart.textContent = st.filter ? "条件に合う、日付の入った行がありません" : "開始・終了に日付（12/25 や 2026-12-25）を入れると、ここに予定が並びます";
      }
      chart.querySelectorAll<HTMLElement>("[data-row]").forEach((e) => {
        const row = shown[Number(e.dataset.row)];
        e.dataset.row = String(row ? body.indexOf(row) + 1 : 0);
      });
      grid.before(chart);
      // 描き直しても見ていた所を保つ。初めて開く時は今日のあたりを出す
      const box = chart;
      const scroll = () => (box.scrollLeft = st.scroll ?? Math.max(0, Number(box.dataset.today ?? 0) - 120));
      box.onscroll = () => box.isConnected && (st.scroll = box.scrollLeft);
      if (box.isConnected) scroll();
      else requestAnimationFrame(scroll);
    };
    render();
    if (costs || pay || record)
      again.set(wrap, () => {
        costs = readRows();
        if (pay) pay = readPay();
        if (!isEditingCell(view)) render();
      });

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
    if (editable) listenRange(view, wrap);
    wrap.onmousedown = (e) => {
      const target = e.target as HTMLElement;
      const pressed = target.closest<HTMLElement>("td[data-r], th[data-r]");
      if (editable && e.button === 0 && pressed && !target.closest("a.cm-link, button")) {
        if (e.shiftKey && !target.closest(".cm-cell-input") && extendTo(view, pressed, e)) return e.preventDefault();
        dropRange(view);
        if (!e.shiftKey && pressed.tagName === "TD") trackDrag(view, pressed); // 見出しは押すと並べ替わる
      }
      if (e.button !== 0 || target.closest("a.cm-link, .cm-cell-input") || target === input) return;
      if (target === basisBox && !isEditingCell(view)) return; // 日付を打ったり選んだりできるように
      if (target === basisBox) {
        e.preventDefault();
        (settle(".cm-evm-basis input") ?? basisBox).focus();
        return;
      }
      if (target.closest(".cm-evm, .cm-trend-box")) return e.preventDefault(); // ボタンは click で受ける
      e.preventDefault();
      const first = () => view.state.doc.lineAt(tableFrom(wrap)).number;
      const lineOf = (row: number) => first() + (row ? row + 1 : 0);
      const act = target.closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act === "fold") {
        const k = foldKey(Number(target.closest<HTMLElement>("[data-group]")?.dataset.group));
        if (!st.folded.delete(k)) st.folded.add(k);
        finishCell(view); // 書きかけがあれば、ここで描き直される
        if (wrap.isConnected) render();
        view.requestMeasure();
        return;
      }
      if (act === "hideTotal" || act === "showTotals") {
        if (act === "showTotals") for (const part of TOTALS) totals?.setHidden(this.key, part, false);
        else {
          totals?.setHidden(this.key, target.closest<HTMLElement>("[data-part]")?.dataset.part === "row" ? "row" : "column", true);
          toast("集計を消しました。表の上の「集計を戻す」で、また出せます");
        }
        finishCell(view); // 書きかけがあれば、ここで描き直される
        if (wrap.isConnected) render();
        view.requestMeasure();
        return;
      }
      if (act === "addUnder") {
        const add = costs?.rows[Number(target.closest<HTMLElement>("[data-group]")?.dataset.group)]?.group?.add;
        if (!evm || !add) return;
        const row = add.row + 2;
        const at = { line: lineOf(row - 1), col: evm.name };
        finishCell(view);
        changeTable(view, () => ({ kind: "insertRow", row, cells: new Map([[evm.no, add.no]]) }), () => [row, evm.name], at);
        return;
      }
      if (act) {
        // 閉じたまとめの行の下に足すと、足した行が見えない
        if (act === "addRow") st.folded.clear();
        const end = { line: lineOf(body.length), col: ncol - 1 };
        if (act === "addRow") changeTable(view, () => ({ kind: "insertRow", row: body.length + 1 }), (_r, _c, rows) => [rows, 0], end);
        else if (act === "addCol") changeTable(view, () => ({ kind: "insertCol", col: ncol }), (_r, _c, _n, cols) => [0, cols - 1], end);
        else if (act === "above") changeTable(view, (row) => ({ kind: "insertRow", row: Math.max(1, row) }), (row, col) => [Math.max(1, row), col]);
        else if (act === "below") changeTable(view, (row) => ({ kind: "insertRow", row: row + 1 }), (row, col) => [row + 1, col]);
        else if (act === "delRow") changeTable(view, (row) => ({ kind: "deleteRow", row }), (row, col, rows) => [Math.min(row, rows), col]);
        else if (act === "left") changeTable(view, (_r, col) => ({ kind: "insertCol", col }), (_r, col) => [0, col]);
        else if (act === "right") changeTable(view, (_r, col) => ({ kind: "insertCol", col: col + 1 }), (_r, col) => [0, col + 1]);
        else if (act === "rowUp" || act === "rowDown") {
          if (st.sort || st.filter) return toast("並べ替えや絞り込みの間は、行を動かせません。「元の並び」を押してから動かしてください");
          st.folded.clear(); // 閉じたまとめの中に入ると、動かした行が見えなくなる
          const d = act === "rowUp" ? -1 : 1;
          changeTable(view, (row) => ({ kind: "moveRow", row, to: row + d }), (row, col, rows) => [row && Math.min(rows, Math.max(1, row + d)), col]);
        } else if (act === "colLeft" || act === "colRight") {
          const d = act === "colLeft" ? -1 : 1;
          changeTable(view, (_r, col) => ({ kind: "moveCol", col, to: col + d }), (row, col, _n, cols) => [row, Math.min(cols - 1, Math.max(0, col + d))]);
        } else if (act === "delCol") changeTable(view, (_r, col) => ({ kind: "deleteCol", col }), (row, col, _n, cols) => [row, Math.min(col, cols - 1)]);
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
        if (editable && plan) {
          const n = Number(row.dataset.row);
          openCell(view, lineOf(n), costs?.rows[n - 1]?.group ? plan.name : plan.start);
        }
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
        if (evm && costs) {
          const wide = (cells: string[]) => Array.from({ length: ncol }, (_, j) => cells[j] ?? "");
          const extra = [calcExportHeads(st.money, evm.unit), ...visible().map((r) => { const c = costOf(r); return c ? calcExport(c.sums, st.money) : []; })];
          data.forEach((row, i) => (data[i] = [...wide(row), ...(extra[i] ?? [])]));
        }
        if (pay) {
          const extra = visible().map((r) => pay?.rows.get(body.indexOf(r)));
          data.forEach((row, i) => (data[i] = [...Array.from({ length: ncol }, (_, j) => row[j] ?? ""), i ? String(extra[i - 1] ?? "") : "金額(円)"]));
        }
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
        st.agg[j] = nextAgg(aggOf(j));
        render();
        return;
      }
      if (target.closest("[data-row-agg]")) {
        st.rowAgg = nextAgg(st.rowAgg);
        render();
        return;
      }
      if (target.closest(".cm-table-tools, tfoot")) return;
      const cell = target.closest<HTMLElement>("[data-r]");
      if (!editable) {
        view.dispatch({ selection: { anchor: tableFrom(wrap) }, userEvent: "select.pointer" });
        view.focus();
      } else if (cell?.dataset.auto !== undefined) {
        finishCell(view);
        const actual = Number(cell.dataset.c) === evm?.actual;
        toast(actual ? "実績工数はここには入れられません。表の上の「自分の実績を入れる」から、かけた時間を入れてください" : "ここは下の作業から自動で出ます。下の作業の行に入れてください");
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
