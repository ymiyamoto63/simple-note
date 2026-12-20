import type { Page } from "./types.ts";

/**
 * ファイルの中身: 先頭に front matter（title / id / folder / tags / pinned / created）、その下は本文の Markdown。
 * VS Code や GitHub でもそのまま読める形にする。
 */
export function serialize(p: Pick<Page, "id" | "title" | "body" | "folder" | "tags" | "pinned" | "createdAt">): string {
  const lines = ["---", `title: ${JSON.stringify(p.title)}`, `id: ${p.id}`];
  if (p.folder) lines.push(`folder: ${JSON.stringify(p.folder)}`);
  if (p.tags.length) lines.push(`tags: [${p.tags.map((t) => JSON.stringify(t)).join(", ")}]`);
  if (p.pinned) lines.push("pinned: true");
  lines.push(`created: ${new Date(p.createdAt).toISOString()}`, "---", "");
  return lines.join("\n") + p.body;
}

export type Parsed = { id?: string; title?: string; folder: string | null; tags: string[]; pinned: boolean; created?: number; body: string };

export function parse(text: string): Parsed {
  const out: Parsed = { folder: null, tags: [], pinned: false, body: text };
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return out;
  out.body = text.slice(m[0].length);
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, k, raw] = kv;
    const v = value(raw);
    if (k === "title" && typeof v === "string") out.title = v;
    else if (k === "id" && typeof v === "string") out.id = v;
    else if (k === "folder" && typeof v === "string") out.folder = v || null;
    else if (k === "tags" && Array.isArray(v)) out.tags = v.map(String).filter(Boolean);
    else if (k === "pinned") out.pinned = v === true || v === "true";
    else if (k === "created" && typeof v === "string") out.created = Date.parse(v) || undefined;
  }
  return out;
}

function value(raw: string): unknown {
  const s = raw.trim();
  if (!s) return "";
  if (s === "true" || s === "false") return s === "true";
  try {
    return JSON.parse(s);
  } catch {
    // 人が手で書いた YAML（引用符なし・[a, b]）も受け付ける
    if (s.startsWith("[") && s.endsWith("]"))
      return s
        .slice(1, -1)
        .split(",")
        .map((x) => x.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    return s.replace(/^["']|["']$/g, "");
  }
}

/** OneDrive のファイル名に使えない文字を除いたタイトル */
export function fileNameFor(title: string) {
  const base = (title || "無題").replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, "_").replace(/^[\s.~]+|[\s.]+$/g, "").slice(0, 120) || "無題";
  return `${base}.md`;
}
