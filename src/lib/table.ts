/** 表示幅（全角は2） */
export function width(s: string) {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    w += c > 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd)) ? 2 : 1;
  }
  return w;
}

/** Excel・スプレッドシートからの TSV か。2列以上ある行が1行以上 */
export function looksLikeTsv(text: string) {
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  return lines.some((l) => l.includes("\t")) && lines.every((l) => !/^\s*[-*>#|]/.test(l) || l.includes("\t"));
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

const escapeCell = (c: string) => c.trim().replace(/\|/g, "\\|").replace(/\n/g, "<br>");

export function tsvToMarkdown(text: string): string {
  const rows = parseTsv(text);
  const cols = Math.max(...rows.map((r) => r.length));
  const cells = rows.map((r) => Array.from({ length: cols }, (_, i) => escapeCell(r[i] ?? "")));
  return formatRows(cells[0], cells.slice(1), Array(cols).fill("---"));
}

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
  const lines = text.split("\n");
  if (lines.length < 2) return text;
  const header = splitRow(lines[0]);
  const aligns = splitRow(lines[1]).map((a) => a.replace(/\s/g, ""));
  const body = lines.slice(2).map(splitRow);
  const cols = Math.max(header.length, ...body.map((r) => r.length));
  const fill = (r: string[]) => Array.from({ length: cols }, (_, i) => r[i] ?? "");
  return formatRows(fill(header), body.map(fill), fill(aligns).map((a) => a || "---"));
}
