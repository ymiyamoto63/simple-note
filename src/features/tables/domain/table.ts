/** 表示幅（全角は2） */
function width(s: string) {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    w += c > 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd)) ? 2 : 1;
  }
  return w;
}

/** Excel・スプレッドシートからの TSV か。2列以上ある行が1行以上 */
export function looksLikeTsv(text: string) {
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  // 行頭のタブは字下げ（ソースコードなど）。文字の後ろにタブがある行が無ければ表ではない
  return lines.some((l) => /[^\t]\t/.test(l)) && lines.every((l) => !/^\s*[-*>#|]/.test(l) || l.includes("\t"));
}

/** TSV（Excel はセル内改行を "..." で囲む）を行×セルに分ける */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  let quoted = false;
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  while (i < s.length) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i += 2;
        continue;
      }
      if (ch === '"') {
        quoted = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === "") {
      quoted = true;
      i++;
      continue;
    }
    if (ch === "\t") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
    i++;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/** parseTsv の逆。改行やタブの入ったセルは "..." で囲む（Excel と同じ） */
export const toTsv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[\t\n"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join("\t")).join("\n");

const escapeCell = (c: string) => c.trim().replace(/\|/g, "\\|").replace(/\n/g, "<br>");

export function tsvToMarkdown(text: string): string {
  const rows = parseTsv(text);
  const cols = Math.max(...rows.map((r) => r.length));
  const cells = rows.map((r) => Array.from({ length: cols }, (_, i) => escapeCell(r[i] ?? "")));
  const [header = [], ...body] = cells;
  return formatRows(header, body, Array(cols).fill("---"));
}

/** 表の見出しの下の区切りの行（| --- | ---: |）か */
export const isTableRule = (line: string) => /^(?=.*-)(?=.*\|)[\s:|-]+$/.test(line);

/** GFM の表の行を、セルの配列に分ける（\| はセル区切りではない） */
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "\\|";
      i++;
    } else if (s[i] === "|") {
      out.push(cur.trim());
      cur = "";
    } else cur += s[i];
  }
  out.push(cur.trim());
  return out;
}

function formatRows(header: string[], body: string[][], aligns: string[]) {
  const cols = header.length;
  const w = Array.from({ length: cols }, (_, i) => Math.max(3, width(header[i] ?? ""), ...body.map((r) => width(r[i] ?? ""))));
  const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - width(s)));
  const line = (r: string[]) => "| " + w.map((n, i) => pad(r[i] ?? "", n)).join(" | ") + " |";
  const sep =
    "| " +
    w
      .map((n, i) => {
        const a = aligns[i] ?? "---";
        const left = a.startsWith(":");
        const right = a.endsWith(":");
        return (left ? ":" : "-") + "-".repeat(Math.max(1, n - 2)) + (right ? ":" : "-");
      })
      .join(" | ") +
    " |";
  return [line(header), sep, ...body.map(line)].join("\n");
}

/** Tab で列幅を揃える */
export function formatTable(text: string): string {
  return text.includes("\n") ? buildGrid(parseGrid(text)) : text;
}

// ---------- 表をその場で編集する時の、Markdown の書き換え ----------
// セル1つの変更ではその場所だけを書き換え、ほかの行やセルには触らない（同時編集の統合でぶつかりにくくするため）

/** 本文のセル ↔ 入力欄の文字。<br> は改行、\| は | として見せる */
export const cellToText = (raw: string) => raw.replace(/<br\s*\/?>/gi, "\n").replace(/\\\|/g, "|");
const textToCell = escapeCell;

/** 行の中の、各セルの範囲（区切りの | は含まない） */
export function cellSpans(line: string): { from: number; to: number }[] {
  const bars: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "|") bars.push(i);
  }
  const start = line.length - line.trimStart().length;
  const end = line.trimEnd().length;
  const edges = [...(bars[0] === start ? [] : [start - 1]), ...bars, ...(bars.length && bars[bars.length - 1] === end - 1 ? [] : [end])];
  return edges.slice(1).map((to, i) => ({ from: (edges[i] ?? 0) + 1, to }));
}

/** 1つのセルを書き換えた行。元の幅に収まるなら桁をそろえたままにする */
export function setCell(line: string, col: number, text: string): string {
  const value = textToCell(text);
  const spans = cellSpans(line);
  const span = spans[col];
  if (span) {
    const { from, to } = span;
    const pad = Math.max(0, width(line.slice(from, to)) - width(value) - 2);
    return line.slice(0, from) + ` ${value}${" ".repeat(pad)} ` + line.slice(to);
  }
  // 列が足りない行は、足りない分のセルを足す
  const base = line.trimEnd().replace(/([^|\\])$/, "$1 |");
  return base + Array.from({ length: col - spans.length }, () => "  |").join("") + ` ${value} |`;
}

type Grid = { indent: string; header: string[]; aligns: string[]; body: string[][] };
function parseGrid(source: string): Grid {
  const lines = source.split("\n");
  const [top = ""] = lines;
  const header = splitRow(top);
  const body = lines.slice(2).map(splitRow);
  const cols = Math.max(header.length, ...body.map((r) => r.length));
  const fill = (r: string[], blank = "") => Array.from({ length: cols }, (_, i) => r[i] || blank);
  return { indent: top.slice(0, top.length - top.trimStart().length), header: fill(header), aligns: fill(splitRow(lines[1] ?? "").map((a) => a.replace(/\s/g, "")), "---"), body: body.map((r) => fill(r)) };
}
const buildGrid = (g: Grid) =>
  formatRows(g.header, g.body, g.aligns)
    .split("\n")
    .map((l) => g.indent + l)
    .join("\n");

/** row は 0 が見出し、1 からが中身の行 */
export type TableOp = { kind: "insertRow"; row: number; /** 列の番号 → 入れておく文字 */ cells?: Map<number, string> } | { kind: "deleteRow"; row: number } | { kind: "insertCol"; col: number } | { kind: "deleteCol"; col: number } | { kind: "moveRow"; row: number; to: number } | { kind: "moveCol"; col: number; to: number } | { kind: "paste"; row: number; col: number; cells: string[][]; /** 書き込まない列（見出しは除く） */ skip?: number };

/** 行・列の追加・削除・移動、Excel の範囲の貼り付け。できない操作（見出しや最後の列の削除、端から外への移動）なら元のまま返す */
export function editTable(source: string, op: TableOp): string {
  const lines = source.split("\n");
  const g = parseGrid(source);
  const cols = g.header.length;
  if (op.kind === "insertRow" || op.kind === "deleteRow") {
    // 見出しの下の区切り線があるので、中身の1行目は lines[2]
    if (op.row < 1) return source;
    if (op.kind === "insertRow") lines.splice(op.row + 1, 0, `${g.indent}|${g.header.map((_h, i) => (op.cells?.get(i) ? ` ${textToCell(op.cells.get(i) ?? "")} |` : "  |")).join("")}`);
    else lines.splice(op.row + 1, 1);
    return lines.join("\n");
  }
  if (op.kind === "moveRow") {
    const [first, last] = [1, lines.length - 2];
    const [moved] = op.row < first || op.row > last || op.to < first || op.to > last ? [] : lines.splice(op.row + 1, 1);
    if (moved !== undefined) lines.splice(op.to + 1, 0, moved);
    return lines.join("\n");
  }
  if (op.kind === "moveCol") {
    if (op.to < 0 || op.to >= cols) return source;
    for (const r of [g.aligns, g.header, ...g.body]) r.splice(op.to, 0, ...r.splice(op.col, 1));
    return buildGrid(g);
  }
  if (op.kind === "insertCol") {
    g.aligns.splice(op.col, 0, "---");
    for (const r of [g.header, ...g.body]) r.splice(op.col, 0, "");
    return buildGrid(g);
  }
  if (op.kind === "deleteCol") {
    if (cols < 2) return source;
    for (const r of [g.aligns, g.header, ...g.body]) r.splice(op.col, 1);
    return buildGrid(g);
  }
  const rows = [g.header, ...g.body];
  const width = Math.max(cols, op.col + Math.max(...op.cells.map((r) => r.length)));
  while (rows.length < op.row + op.cells.length) rows.push([]);
  for (const r of rows) while (r.length < width) r.push("");
  while (g.aligns.length < width) g.aligns.push("---");
  op.cells.forEach((r, i) => {
    const row = rows[op.row + i];
    r.forEach((c, j) => {
      if (row && (op.row + i === 0 || op.col + j !== op.skip)) row[op.col + j] = textToCell(c);
    });
  });
  return buildGrid({ ...g, body: rows.slice(1) });
}
