import type { Page } from "./types.ts";

/**
 * ファイルの中身: 先頭に front matter（title / id / folder / pinned / created）。folder はワークスペース、その下は本文の Markdown。
 * VS Code や GitHub でもそのまま読める形にする。
 */
export function serialize(p: Pick<Page, "id" | "title" | "body" | "folder" | "pinned" | "createdAt">): string {
  const lines = ["---", `title: ${JSON.stringify(p.title)}`, `id: ${p.id}`];
  if (p.folder) lines.push(`folder: ${JSON.stringify(p.folder)}`);
  if (p.pinned) lines.push("pinned: true");
  lines.push(`created: ${new Date(p.createdAt).toISOString()}`, "---", "");
  return lines.join("\n") + p.body;
}

export function relativeAttachmentLinks(markdown: string, prefix: string): string {
  return markdown.replace(/\]\(\/f\/([0-9a-f]{32}(?:\.[a-z0-9]{1,8})?)\)/g, (_, name: string) => `](${prefix}${name})`);
}

export type Parsed = { id?: string; title?: string; folder: string | null; pinned: boolean; created?: number; body: string };

export function parse(text: string): Parsed {
  const out: Parsed = { folder: null, pinned: false, body: text };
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
    else if (k === "folder" && typeof v === "string") out.folder = normalizeWorkspace(v);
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

/** 長さを切り詰める。絵文字などの途中で切れて半端になった文字は捨てる（URL にできず、書き出しが止まるため） */
const cut = (s: string, n: number) => s.slice(0, n).replace(/\p{Surrogate}/gu, "");

/** OneDrive のファイル名に使えない文字を除いたタイトル */
export function fileNameFor(title: string) {
  const base = cut((title || "無題").replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, "_").replace(/^[\s.~]+|[\s.]+$/g, ""), 120) || "無題";
  return `${base}.md`;
}

/** ワークスペース名を整える: 「 開発 / / 設計 」→「開発/設計」。空なら null（未分類） */
export function normalizeWorkspace(s: string | null | undefined): string | null {
  if (!s) return null;
  const parts = s
    .split("/")
    .map((x) => x.trim())
    .filter(Boolean);
  return parts.length ? cut(parts.join("/"), 100).replace(/[\s/]+$/, "") : null;
}

/** ワークスペースをファイルの置き場所にする: 「開発/設計」→「開発/設計/」。各段はファイル名に使える文字だけにする */
export function dirFor(workspace: string | null): string {
  if (!workspace) return "";
  return workspace
    .split("/")
    .map((x) => fileNameFor(x).replace(/\.md$/, ""))
    .join("/") + "/";
}
