import { dayOf } from "../../../../shared/due";
import { fenceScanner } from "../../../../shared/fence";
import { fold } from "../../../../shared/normalize";
import { sameName } from "../../../../shared/people";
import type { Page } from "../../../../shared/types";
import { dayKey } from "../../../note/calendar";
import { addDays, clean } from "../../schedule/domain/schedule";
import { cellToText, isTableRule, setCell, splitRow } from "../../tables/domain/table";
import { parseNum, plain } from "../../tables/domain/tableView";
import { type EvmColumns, evmColumns, leavesOf, type Logged } from "./evm";
import { rateFor, type Rates } from "./rates";

/**
 * 実績表。題名が「実績表：名前」のページに、その人が週ごと・作業ごとにかけた時間を1行ずつ残す。
 *   週（月曜の日付）・工数管理表（ページへのリンク）・No・作業・時間
 * 工数管理表の実績工数は、ここの合計から出す（本文は書き換えない）。
 */
export type Entry = {
  who: string;
  /** 書いてある実績表のページ */
  sheetId: string;
  /** 工数管理表のページ */
  target: string;
  week: Date;
  no: string;
  /** 作業の名前。同じ名前がほかにもあれば「設計 › レビュー」のように上の段から */
  label: string;
  hours: number;
};
type Sheet = { pageId: string; who: string; createdAt: number; entries: Entry[]; /** 週か時間か工数管理表を読めない行の数 */ bad: number };
export type Timesheets = { sheets: Sheet[]; /** 工数管理表のページ → 入力された時間 */ byTarget: Map<string, Entry[]> };

const HEADS = ["週", "工数管理表", "No", "作業", "時間"];
export const SHEET_FOLDER = "実績表";
export const sheetTitle = (who: string) => `実績表：${who}`;
/** 実績表なら、だれの物か。複製したページを数えると二重になるので除く */
export const sheetOwner = (title: string): string | null => (title.endsWith(" のコピー") ? null : (/^\s*実績表\s*[:：]\s*(\S.*?)\s*$/.exec(title)?.[1] ?? null));

/** その日を含む週の月曜 */
export const weekOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

const SEP = " › ";
const key = (s: string) => fold(cellToText(plain(s))).replace(/\s+/g, "");
const noKey = (s: string) => plain(s).normalize("NFKC").trim().replace(/\.$/, "");

type SheetColumns = { week: number; target: number; no: number; label: number; hours: number };
function sheetColumns(header: string[]): SheetColumns | null {
  const heads = header.map(clean);
  const at = (h: string) => heads.indexOf(clean(h));
  const [week, target, no, label, hours] = [at("週"), at("工数管理表"), at("No"), at("作業"), heads.findIndex((h) => h.startsWith("時間"))];
  return week < 0 || target < 0 || label < 0 || hours < 0 ? null : { week, target, no, label, hours };
}

type Row = { line: number; cells: string[]; col: SheetColumns; entry: Omit<Entry, "who" | "sheetId"> | null };
/** 実績表の行。end は最後の表の、最後の行 */
function readRows(lines: string[], now: Date): { rows: Row[]; col: SheetColumns | null; header: string[]; end: number } {
  const out: ReturnType<typeof readRows> = { rows: [], col: null, header: [], end: -1 };
  const inFence = fenceScanner();
  let col: SheetColumns | null = null;
  lines.forEach((l, i) => {
    if (inFence(l) || !/^\s*\|/.test(l)) return void (col = null);
    if (isTableRule(l)) return void (col && (out.end = i));
    const cells = splitRow(l);
    if (isTableRule(lines[i + 1] ?? "")) {
      col = sheetColumns(cells);
      if (col) Object.assign(out, { col, header: cells });
      return;
    }
    if (!col) return;
    out.end = i;
    if (!cells.some((c) => c.trim())) return;
    const at = (c: number) => cells[c] ?? "";
    const week = dayOf(plain(at(col.week)), now);
    const target = /\/p\/([\w-]+)/.exec(at(col.target))?.[1];
    const n = parseNum(at(col.hours));
    const ok = week && target && n && n.value >= 0 && /^(時間?|h)?$/i.test(n.suffix) && key(at(col.label));
    out.rows.push({ line: i, cells, col, entry: ok ? { target, week: weekOf(week), no: noKey(at(col.no)), label: cellToText(plain(at(col.label))).replace(/\s+/g, " ").trim(), hours: n.value } : null });
  });
  return out;
}

export function readSheet(page: Pick<Page, "id" | "title" | "body" | "createdAt">, now = new Date()): Sheet | null {
  const who = sheetOwner(page.title);
  if (!who) return null;
  const { rows } = readRows(page.body.split("\n"), now);
  const entries = rows.flatMap((r) => (r.entry ? [{ ...r.entry, who, sheetId: page.id }] : []));
  return { pageId: page.id, who, createdAt: page.createdAt, entries, bad: rows.length - entries.length };
}

export type Pay = { /** 1時間の円。単価が分からなければ null */ yen: number | null; /** ランクが決まっていないので標準単価を使った */ standard: boolean; /** 表の中身の行 → 円。読めない行は入れない */ rows: Map<number, number> };
/**
 * 実績表の表1つ（source）の、行ごとの金額。実績表の表でなければ null。
 * 単価の引き方は、工数管理表の実績の金額と同じ。足して合計が合うように、行ごとに円に丸める
 */
export function payOf(source: string, who: string, rates: Rates, now = new Date()): Pay | null {
  const { rows, col } = readRows(source.split("\n"), now);
  if (!col) return null;
  const rate = rateFor(who, "人時", rates);
  // 頭の2行は、見出しと区切り
  return { yen: rate?.yen ?? null, standard: !!rate?.standard, rows: new Map(rate ? rows.flatMap((r) => (r.entry ? [[r.line - 2, Math.round(r.entry.hours * rate.yen)] as const] : [])) : []) };
}

const cache = new WeakMap<Page, Sheet | null>();
let last: { key: Sheet[]; value: Timesheets } = { key: [], value: { sheets: [], byTarget: new Map() } };
/** 今の全員の実績表。どのページも変わっていなければ、前と同じ物を返す */
export function timesheetsOf(pages: Iterable<Page>, skipFolder = ""): Timesheets {
  const sheets: Sheet[] = [];
  for (const p of pages) {
    if (!p.title.includes("実績表") || (skipFolder && p.folder === skipFolder)) continue;
    let s = cache.get(p);
    if (s === undefined) cache.set(p, (s = readSheet(p)));
    if (s) sheets.push(s);
  }
  // 同じ人の実績表が2つある時は、古い方に書く
  sheets.sort((a, b) => a.createdAt - b.createdAt || (a.pageId < b.pageId ? -1 : 1));
  if (sheets.length !== last.key.length || sheets.some((s, i) => s !== last.key[i])) {
    const byTarget = new Map<string, Entry[]>();
    for (const e of sheets.flatMap((s) => s.entries)) byTarget.set(e.target, [...(byTarget.get(e.target) ?? []), e]);
    last = { key: sheets, value: { sheets, byTarget } };
  }
  return last.value;
}
export const sheetsOf = (all: Timesheets, who: string) => all.sheets.filter((s) => sameName(s.who, who));

/** 工数管理表の、時間を入れられる作業（下の作業をまとめる行は除く） */
export type WorkItem = { /** ページの中の何番目の工数管理表か */ table: number; /** 表の中身の何行目か */ row: number; no: string; name: string; path: string[]; label: string; who: string; start: string; end: string; progress: string };

/** ページの中の工数管理表。line は見出しの行（0 から） */
export function evmTables(body: string): { line: number; col: EvmColumns; rows: string[][] }[] {
  const lines = body.split("\n");
  const out: ReturnType<typeof evmTables> = [];
  const inFence = fenceScanner();
  let open: string[][] | null = null;
  lines.forEach((raw, i) => {
    // 引用の中の表も、画面では工数管理表になる
    const l = raw.replace(/^\s*(?:>\s?)+/, "");
    if (inFence(raw) || !/^\s*\|/.test(l)) return void (open = null);
    if (isTableRule(l)) return;
    const cells = splitRow(l);
    if (isTableRule((lines[i + 1] ?? "").replace(/^\s*(?:>\s?)+/, ""))) {
      const col = evmColumns(cells);
      open = col ? [] : null;
      if (col && open) out.push({ line: i, col, rows: open });
    } else open?.push(cells);
  });
  return out;
}

export function workItems(tables: ReturnType<typeof evmTables>): WorkItem[] {
  const items = tables.flatMap(({ col, rows }, table) =>
    leavesOf(rows, col).map(({ row, path, who }): WorkItem => {
      const text = (s: string) => cellToText(plain(s)).replace(/\s+/g, " ").trim();
      const at = (c: number) => text(rows[row]?.[c] ?? "");
      const names = path.map((p) => cellToText(p).replace(/\s+/g, " ").trim());
      const name = names.at(-1) ?? "";
      return { table, row, no: noKey(at(col.no)), name, path: names, label: name, who: text(who), start: at(col.start), end: at(col.end), progress: at(col.progress) };
    }),
  );
  const count = new Map<string, number>();
  for (const t of items) count.set(key(t.name), (count.get(key(t.name)) ?? 0) + 1);
  for (const t of items) if ((count.get(key(t.name)) ?? 0) > 1) t.label = t.path.join(SEP);
  return items;
}

const pageItems = new WeakMap<Page, WorkItem[]>();
export function workItemsOf(page: Page): WorkItem[] {
  let items = pageItems.get(page);
  if (!items) pageItems.set(page, (items = page.body.includes("工数") ? workItems(evmTables(page.body)) : []));
  return items;
}

/**
 * 入力された時間が、どの作業の物か。名前で探し、同じ名前がいくつもあれば上の段の名前と番号で決める。
 * 番号だけが同じ行には付けない（行を足すと番号はずれるので、違う作業に付いてしまう）。決められなければ null
 */
export function matcher(items: WorkItem[]) {
  const paths = items.map((t) => ({ t, full: `/${t.path.map(key).join("/")}` }));
  return (e: Pick<Entry, "label" | "no">): WorkItem | null => {
    const parts = e.label.split(SEP.trim()).map(key);
    const tail = `/${parts.join("/")}`;
    const hits = paths.filter((p) => p.full.endsWith(tail)).map((p) => p.t);
    const same = hits.length > 1 ? hits.filter((t) => t.no && t.no === e.no) : hits;
    return same.length === 1 ? (same[0] ?? null) : null;
  };
}

/** table 番目の工数管理表の、行 → 各人の時間。基準日より後に始まる週は数えない */
export function loggedRows(items: WorkItem[], entries: Entry[], table: number, basis: Date): { rows: Map<number, Logged[]>; lost: Entry[] } {
  const find = matcher(items);
  const rows = new Map<number, Logged[]>();
  const lost: Entry[] = [];
  for (const e of entries) {
    const t = find(e);
    if (!t) lost.push(e);
    if (t?.table !== table) continue;
    const list = rows.get(t.row) ?? [];
    rows.set(t.row, list);
    if (e.week > basis) continue;
    const mine = list.find((x) => sameName(x.who, e.who));
    if (mine) mine.hours += e.hours;
    else list.push({ who: e.who, hours: e.hours });
  }
  return { rows, lost };
}

const INTRO = "工数管理表にかけた時間を、週ごとに残したページです。「実績の入力」から入れると、ここに1行ずつ足されます。週は月曜の日付、時間は1週間の合計です。";
export const newSheetBody = () => `${INTRO}\n\n| ${HEADS.join(" | ")} |\n| --- | --- | --- | --- | ---: |\n`;

const rowText = (cells: string[]) => `| ${cells.join(" | ")} |`;
const cellText = (s: string) => s.replace(/\\?\|/g, "\\|").replace(/\s+/g, " ").trim();
const hoursText = (n: number) => String(Math.round(n * 100) / 100);

export type Target = { id: string; title: string };
/**
 * その週の、その作業の時間を書く。null なら行を消す。ほかの行には触らない。
 * isSame は、同じ作業の行を見分ける（名前を変える前の行も含む）
 */
export function setHours(body: string, week: Date, target: Target, item: Pick<WorkItem, "no" | "label">, isSame: (e: Pick<Entry, "label" | "no">) => boolean, hours: number | null, now = new Date()): string {
  let lines = body.split("\n");
  let sheet = readRows(lines, now);
  if (!sheet.col) {
    if (hours === null) return body;
    lines = [...body.trimEnd().split("\n"), "", rowText(HEADS), "| --- | --- | --- | --- | ---: |", ""];
    sheet = readRows(lines, now);
  }
  const { rows, col, header, end } = sheet;
  if (!col) return body;
  const own = rows.filter((r) => r.entry?.target === target.id && +r.entry.week === +week && isSame(r.entry));
  const title = cellText(target.title.replace(/[[\]]/g, "")) || "無題";
  const values = new Map([
    [col.week, dayKey(week)],
    [col.target, `[${title}](/p/${target.id})`],
    [col.no, cellText(item.no)],
    [col.label, cellText(item.label)],
    [col.hours, hours === null ? "" : hoursText(hours)],
  ]);
  const drop = new Set(own.slice(hours === null ? 0 : 1).map((r) => r.line));
  const [first] = own;
  if (hours !== null && first) lines[first.line] = rowText(first.cells.map((c, i) => values.get(i) ?? c));
  else if (hours !== null) {
    // 新しい週を上に。同じ週の中では下に足す
    const older = rows.find((r) => r.entry && r.entry.week < week);
    lines.splice(older ? older.line : end + 1, 0, rowText(header.map((_h, i) => values.get(i) ?? "")));
  }
  return lines.filter((_l, i) => !drop.has(i)).join("\n");
}

/** 作業の名前が変わって行き先の無くなった行を、選んだ作業に付け直す */
export function relabel(body: string, target: string, from: Pick<Entry, "no" | "label">, to: Pick<WorkItem, "no" | "label">, now = new Date()): string {
  const lines = body.split("\n");
  for (const { line, cells, col, entry } of readRows(lines, now).rows) {
    if (entry?.target !== target || entry.no !== from.no || key(entry.label) !== key(from.label)) continue;
    lines[line] = rowText(cells.map((c, i) => (i === col.no ? cellText(to.no) : i === col.label ? cellText(to.label) : c)));
  }
  return lines.join("\n");
}

/** 画面で入れた時間。空なら null、読めなければ undefined */
export function parseHours(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const n = parseNum(text);
  return n && n.value >= 0 && n.value <= 168 && /^(時間?|h)?$/i.test(n.suffix) ? Math.round(n.value * 100) / 100 : undefined;
}

/** 画面で入れた進捗（0〜100）。空なら null、読めなければ undefined */
export function parseProgress(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const n = parseNum(text);
  return n && n.value >= 0 && n.value <= 100 && /^[%％]?$/.test(n.suffix) ? Math.round(n.value) : undefined;
}

/**
 * 工数管理表のページで、その作業の進捗のセルだけを書き換える。作業は今の本文から名前で探し、決められなければ null。
 * % を付けずに書いてある表では、付けない
 */
export function setProgress(body: string, item: Pick<WorkItem, "no" | "label">, value: number | null): string | null {
  const tables = evmTables(body);
  const hit = matcher(workItems(tables))(item);
  const table = hit && tables[hit.table];
  if (!hit || !table) return null;
  const lines = body.split("\n");
  const at = table.line + 2 + hit.row; // 見出しと区切りの下
  const [, quote = "", row = ""] = /^(\s*(?:>\s?)*)(.*)$/.exec(lines[at] ?? "") ?? [];
  const bare = [hit.row, ...table.rows.keys()].map((i) => (table.rows[i]?.[table.col.progress] ?? "").trim()).find((c) => /\d/.test(c));
  const unit = bare && /^\d+(?:\.\d+)?$/.test(bare) ? "" : "%";
  lines[at] = quote + setCell(row, table.col.progress, value === null ? "" : `${value}${unit}`);
  return lines.join("\n");
}
