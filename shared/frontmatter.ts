import { okfText, readOkf, toOkfFile } from "./okf.ts";

/** ファイルの中身: 先頭に OKF のメタデータ、その下は本文の Markdown。VS Code や GitHub でもそのまま読める形にする */
export const serialize = toOkfFile;

export function relativeAttachmentLinks(markdown: string, prefix: string): string {
  return markdown.replace(/\]\(\/f\/([0-9a-f]{32}(?:\.[a-z0-9]{1,8})?)\)/g, (_, name: string) => `](${prefix}${name})`);
}

export type Parsed = { id?: string; title?: string; folder: string | null; pinned: boolean; created?: number; body: string };

/** 書き出したファイルを読む。OKF にする前の形式（id / folder / pinned / created）も読める */
export function parse(text: string): Parsed {
  const okf = readOkf(text);
  if (!okf) return { folder: null, pinned: false, body: text };
  const get = (key: string, old: string) => okfText(okf, `x-simple-note-${key}`) || okfText(okf, old);
  return {
    id: get("id", "id") || undefined,
    title: okfText(okf, "title") || undefined,
    folder: normalizeWorkspace(get("workspace", "folder")),
    pinned: get("pinned", "pinned") === "true",
    created: Date.parse(get("created", "created")) || undefined,
    body: text.slice(okf.end),
  };
}

/** 長さを切り詰める。絵文字などの途中で切れて半端になった文字は捨てる（URL にできず、書き出しが止まるため） */
const cut = (s: string, n: number) => s.slice(0, n).replace(/\p{Surrogate}/gu, "");

/** SharePoint・Windows のファイル名に使えない文字を除いたタイトル */
const baseName = (title: string) =>
  cut((title || "無題").replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, "_").replace(/^[\s.~]+|[\s.]+$/g, ""), 120) || "無題";
export function fileNameFor(title: string) {
  const base = baseName(title);
  // index.md と log.md は OKF で使い道が決まっている名前なので、ページには使わない
  return /^(index|log)$/i.test(base) ? `${base}_.md` : `${base}.md`;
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

/** 「開発/設計/API」→ ["開発", "開発/設計", "開発/設計/API"] */
export function ancestors(path: string | null): string[] {
  if (!path) return [];
  const parts = path.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** ワークスペースをファイルの置き場所にする: 「開発/設計」→「開発/設計/」。各段はファイル名に使える文字だけにする */
export function dirFor(workspace: string | null): string {
  if (!workspace) return "";
  return workspace
    .split("/")
    .map(baseName)
    .join("/") + "/";
}
