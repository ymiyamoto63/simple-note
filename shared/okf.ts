import { byText } from "./collate.ts";

/**
 * OKF（Open Knowledge Format）v0.3 のメタデータ。Markdown の先頭に --- で挟んだ YAML で書く。
 * 仕様: https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md
 *
 * 本文の先頭に書かれた OKF（type・description・status など）と、アプリが知っていること
 * （題名・更新者・日時・ワークスペース）を1つにまとめて、ファイルに書き出す。
 * YAML の部品は入れず、1行ずつ見る。書かれた項目は、YAML として読めない時だけ引用符を補う。
 */
export const OKF_VERSION = "0.3";
export const DEFAULT_TYPE = "ノート";
/** アプリ独自の項目の頭（仕様 §4.1 の x-<名前>-…） */
const OWN = "x-simple-note-";
/** 画面で選べる種類と状態 */
export const OKF_TYPES = [DEFAULT_TYPE, "設計書", "仕様書", "議事録", "手順書", "作業記録", "調査メモ", "決定記録", "用語"];
export const OKF_STATUS: [value: string, label: string][] = [
  ["draft", "下書き"],
  ["stable", "確定"],
  ["deprecated", "廃止"],
];
const KNOWN = new Set(["type", "title", "description", "resource", "tags", "status", "superseded_by", "stale_after", "sources", "usage_window", "generated", "verified"]);
const MAX_LINES = 200;

type Entry = { key: string; lines: string[] };
export type Okf = { entries: Entry[]; /** 本文が始まる位置（文字数） */ end: number };

/**
 * 本文の先頭の OKF を読む。無ければ null。
 * 区切り線（---）で始まるだけの文章を取り違えないよう、全部の行が YAML の形で、OKF の項目が1つ以上ある時だけ認める。
 */
export function readOkf(text: string): Okf | null {
  if (!/^---\r?\n/.test(text)) return null;
  const entries: Entry[] = [];
  const keys = new Set<string>();
  let pos = text.indexOf("\n") + 1;
  for (let n = 0; n < MAX_LINES && pos < text.length; n++) {
    const nl = text.indexOf("\n", pos);
    const next = nl < 0 ? text.length : nl + 1;
    const line = text.slice(pos, nl < 0 ? next : nl).replace(/\r$/, "");
    pos = next;
    if (line === "---") return [...keys].some((k) => KNOWN.has(k)) ? { entries, end: pos } : null;
    const last = entries[entries.length - 1];
    const m = /^([A-Za-z_][\w.-]*):(?:\s|$)/.exec(line);
    if (m) {
      const [, key = ""] = m;
      if (keys.has(key)) return null;
      keys.add(key);
      entries.push({ key, lines: [line] });
    } else if (!line.trim() || line.startsWith("#")) {
      if (last) last.lines.push(line);
    } else if (last && /^(?: +\S|- |-$)/.test(line)) last.lines.push(line);
    else return null;
  }
  return null;
}

const firstLine = (e: Entry) => e.lines[0] ?? "";
const indentOf = (line: string) => line.length - line.replace(/^ +/, "").length;
const head = (e: Entry) => firstLine(e).slice(e.key.length + 1).trim();
const isBlock = (v: string) => /^[|>][+-]?\d?[+-]?(?:\s+#.*)?$/.test(v);

/** 1つの項目の値を文字列で。書いていない・一覧などの入れ子は "" */
export function okfText(okf: Okf | null, key: string): string {
  const e = okf?.entries.find((x) => x.key === key);
  if (!e) return "";
  const v = head(e);
  const rest = e.lines.slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (isBlock(v)) return rest.join(" ");
  if (!v || /^[[{]/.test(v)) return "";
  const s = unquote([v, ...rest].join(" "));
  return s === "~" || s === "null" ? "" : s;
}

/** 一覧の値。1つだけ書いてあれば1件の一覧とみなす（仕様 §11.2） */
export function okfList(okf: Okf | null, key: string): string[] {
  const e = okf?.entries.find((x) => x.key === key);
  if (!e) return [];
  const v = [head(e), ...e.lines.slice(1).map((l) => l.trim())].filter((l) => l && !l.startsWith("#"));
  if (v[0]?.startsWith("[")) {
    const inner = v.join(" ").replace(/\s+#.*$/, "").replace(/^\[|\]$/g, "");
    return (inner.match(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+/g) ?? []).map((s) => unquote(s.trim())).filter(Boolean);
  }
  if (!head(e)) return v.map((s) => unquote(s.replace(/^-\s*/, ""))).filter(Boolean);
  const one = okfText(okf, key);
  return one ? [one] : [];
}

function unquote(raw: string): string {
  const s = raw.replace(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^"'].*?)\s+#.*$/, "$1").trim();
  if (/^'.*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
  if (/^".*"$/.test(s)) {
    try {
      return String(JSON.parse(s));
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
}

/** YAML の二重引用符の文字列。YAML に生で書けない制御文字も \u… にする */
const quote = (s: string) => JSON.stringify(s).replace(/[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const QUOTED = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'`;
const PLAIN = String.raw`(?:[^\s,\[\]{}"'#&*!|>%@\x60:?-]|[-:?](?=[^\s,\[\]{}]))(?:[^,\[\]{}#:]|:(?=[^\s,\[\]{}])|(?<=\S)#)*`;
const ITEM = `\\s*(?:${QUOTED}|${PLAIN})\\s*`;
const PAIR = `\\s*[A-Za-z_][\\w.-]*:(?:\\s${ITEM})?\\s*`;
const FLOW = new RegExp(`\\[(?:${ITEM}(?:,${ITEM})*,?)?\\s*\\]|\\{(?:${PAIR}(?:,${PAIR})*,?)?\\s*\\}`, "g");

/** [a, b] や { by: x } が YAML として読めるか。内側から順に1語へ畳んでいく */
function validFlow(s: string): boolean {
  if (s.length > 2000) return false;
  let cur = s.replace(/([\]}])\s+#.*$/, "$1");
  for (let i = 0; i < 6; i++) {
    const next = cur.replace(FLOW, "x");
    if (next === "x") return true;
    if (next === cur) return false;
    cur = next;
  }
  return false;
}

/** 1行の値を、YAML として読める形に。そのままで読めるなら変えない（仕様 §4: 変えていない値は書き直さない） */
function scalar(raw: string): string {
  const v = raw.trim();
  if (!v) return "";
  if (/^[[{]/.test(v)) return validFlow(v) ? v : quote(v);
  if (v.startsWith("'")) return /^'(?:[^']|'')*'(?:\s+#.*)?$/.test(v) ? v : quote(v);
  if (v.startsWith('"')) {
    const m = /^("(?:[^"\\]|\\.)*")(?:\s+#.*)?$/.exec(v);
    try {
      if (m?.[1]) return JSON.parse(m[1]), v;
    } catch {
      // 下で引用符を付け直す
    }
    return quote(v);
  }
  if (/^[\],}#&*!|>%@`]|^[-?:](?:\s|$)|:(?:\s|$)|[\t\u0000-\u001f\u007f-\u009f\ufeff]/.test(v)) return quote(v);
  return v;
}

/** 書かれた項目を、そのまま（読めない所だけ直して）書き出す行にする */
function entryLines(e: Entry): string[] {
  const v = head(e);
  const lines = e.lines.slice(1).filter((l) => l.trim());
  if (isBlock(v)) {
    // 字下げの無い行や、1行目より浅い行があると YAML として読めないので、字下げをそろえる
    const min = Number(/\d/.exec(v.split("#")[0] ?? "")?.[0]) || Math.max(indentOf(lines[0] ?? ""), 1);
    if (lines.every((l) => indentOf(l) >= min)) return e.lines;
    return [firstLine(e), ...e.lines.slice(1).map((l) => (l.trim() && indentOf(l) < min ? " ".repeat(min) + l.trim() : l))];
  }
  const comments = lines.map((l) => l.trim()).filter((l) => l.startsWith("#"));
  const more = lines.filter((l) => !l.trim().startsWith("#"));
  if (v || !more.length) {
    const fixed = scalar([v, ...more.map((l) => l.trim())].join(" "));
    // 1行で書いてある値は、読めるなら元の行のまま
    return [!more.length && fixed === v ? firstLine(e).trimEnd() : `${e.key}: ${fixed}`, ...comments];
  }
  // 入れ子の一覧・項目
  const nested = more.map((l) => {
    const [, lead = "", key = "", value = l] = /^(\s*(?:- +)*)([A-Za-z_][\w.-]*:(?=\s|$)\s*)?(.*)$/.exec(l) ?? [];
    return `${lead}${key}${scalar(value)}`;
  });
  return isTree(nested) ? [`${e.key}:`, ...nested, ...comments] : [`${e.key}: ${quote(more.map((l) => l.trim()).join(" "))}`, ...comments];
}

/** 字下げで書いた一覧（- a）と項目（k: v）が、YAML として読める並びか */
function isTree(lines: string[]): boolean {
  /** 開いている段。col = 字下げ、list = 一覧か、open = 次に深い段を置けるか */
  const stack: { col: number; list: boolean; open: boolean; keys: Set<string> }[] = [];
  for (const [n, line] of lines.entries()) {
    let col = indentOf(line);
    let rest = line.slice(col);
    for (let first = true; ; first = false) {
      if (first) while ((stack.at(-1)?.col ?? -1) > col) stack.pop();
      const list = /^-(?:\s|$)/.test(rest);
      const key = list ? null : (/^([A-Za-z_][\w.-]*):(?:\s|$)/.exec(rest)?.[1] ?? null);
      let top = stack[stack.length - 1];
      // 「key:」の下の一覧は、同じ字下げでも書ける。一覧が終わって次の項目に移る時は、その段を閉じる
      if (top && top.col === col && top.list && !list && stack[stack.length - 2]?.col === col) {
        stack.pop();
        top = stack[stack.length - 1];
      }
      if (!top || top.col < col || (top.col === col && !top.list && list)) {
        if (top ? !top.open : n > 0) return false;
        if (!list && key === null) return false;
        if (top) top.open = false;
        stack.push((top = { col, list, open: false, keys: new Set() }));
      } else if (top.col !== col || top.list !== list) return false;
      if (list) {
        const m = /^-\s*/.exec(rest)?.[0] ?? "";
        rest = rest.slice(m.length);
        top.open = !rest;
        if (!/^(?:- |-$|[A-Za-z_][\w.-]*:(?:\s|$))/.test(rest)) break;
        top.open = true;
        col += m.length;
        continue;
      }
      if (key === null || top.keys.has(key)) return false;
      top.keys.add(key);
      top.open = !rest.slice(key.length + 1).trim();
      break;
    }
  }
  return true;
}

/**
 * 本文の先頭の OKF の項目を values に変えた本文を返す。空の値は項目ごと消し、残る項目が無ければ --- ごと消す。
 * 値が変わらない項目と、values に無い項目は、書いてある行のまま残す
 */
export function setOkf(text: string, values: [key: string, value: string][]): string {
  const okf = readOkf(text);
  const entries = [...(okf?.entries ?? [])];
  values.forEach(([key, raw], n) => {
    const value = raw.replace(/\s+/g, " ").trim();
    if (value === okfText(okf, key)) return;
    const at = entries.findIndex((e) => e.key === key);
    if (!value) return void (at >= 0 && entries.splice(at, 1));
    const plain: Entry = { key, lines: [`${key}: ${value}`] };
    // そのまま書くと別の意味になる値（引用符・# ・コロンなど）は、引用符で囲む
    const safe = scalar(value) === value && okfText({ entries: [plain], end: 0 }, key) === value;
    const comments = (entries[at]?.lines.slice(1) ?? []).filter((l) => l.startsWith("#"));
    const entry: Entry = { key, lines: [safe ? `${key}: ${value}` : `${key}: ${quote(value)}`, ...comments] };
    if (at >= 0) return void (entries[at] = entry);
    // 新しい項目は、values の順で前にある項目の下へ
    const before = values.slice(0, n).map(([k]) => entries.findIndex((e) => e.key === k));
    entries.splice(Math.max(-1, ...before) + 1, 0, entry);
  });
  const body = text.slice(okf?.end ?? 0);
  if (!entries.length) return body;
  if (!entries.some((e) => KNOWN.has(e.key))) entries.unshift({ key: "type", lines: [`type: ${DEFAULT_TYPE}`] });
  return `---\n${entries.flatMap((e) => e.lines).join("\n")}\n---\n${body}`;
}

export type OkfPage = { id: string; title: string; body: string; folder: string | null; pinned: boolean; updatedBy: string; createdAt: number; updatedAt: number };

/** 書いた人（仕様 §7）。会議の要約はサーバーが自動で作るので process */
const actor = (name: string) => (name === "Teams 会議" ? "process:teams-meeting" : `human:${name || "名無し"}`);
const iso = (t: number) => new Date(t).toISOString();

/** ページを OKF の Markdown ファイルにする */
export function toOkfFile(p: OkfPage): string {
  const okf = readOkf(p.body);
  const wrote = okf?.entries ?? [];
  const lines = ["---"];
  const type = wrote.find((e) => e.key === "type");
  lines.push(...(type && okfText(okf, "type") ? entryLines(type) : [`type: ${DEFAULT_TYPE}`]));
  lines.push(`title: ${quote(p.title || "無題")}`);
  // 題名・最後に変えた人と日時は、アプリの記録が正しい。残りは書かれたものを落とさず全部残す
  for (const e of wrote) if (!["type", "title", "generated"].includes(e.key) && !e.key.startsWith(OWN)) lines.push(...entryLines(e));
  lines.push(`generated: { by: ${quote(actor(p.updatedBy))}, at: "${iso(p.updatedAt)}" }`);
  lines.push(`${OWN}id: ${quote(p.id)}`);
  if (p.folder) lines.push(`${OWN}workspace: ${quote(p.folder)}`);
  if (p.pinned) lines.push(`${OWN}pinned: true`);
  lines.push(`${OWN}created: "${iso(p.createdAt)}"`, "---", "");
  return lines.join("\n") + p.body.slice(okf?.end ?? 0);
}

/** 書き出し先のいちばん上に置く index.md（仕様 §8）。ワークスペースごとのページの一覧 */
export function okfIndex(pages: { path: string; title: string; workspace: string | null; description: string }[]): string {
  const groups = new Map<string, string[]>();
  const sorted = [...pages].sort((a, b) => byText(a.workspace ?? "", b.workspace ?? "") || byText(a.title, b.title) || (a.path < b.path ? -1 : 1));
  for (const p of sorted) {
    const name = p.workspace ?? "未分類";
    const text = (p.title || "無題").replace(/[\\[\]]/g, "\\$&").replace(/\s+/g, " ");
    const url = p.path.split("/").map((s) => encodeURIComponent(s).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))).join("/");
    const line = `* [${text}](${url})${p.description ? ` - ${p.description.replace(/\s+/g, " ")}` : ""}`;
    groups.set(name, [...(groups.get(name) ?? []), line]);
  }
  const body = [...groups].map(([name, list]) => `# ${name}\n\n${list.join("\n")}\n`).join("\n") || "# ページ\n";
  return `---\nokf_version: "${OKF_VERSION}"\ntitle: サクノ\n${INDEX_MARK}\n---\n\n${body}`;
}
/** 自分が書いた index.md の印。無い index.md は人が置いたものなので上書きしない */
export const INDEX_MARK = `${OWN}index: true`;
export const okfDescription = (body: string) => okfText(readOkf(body), "description");
