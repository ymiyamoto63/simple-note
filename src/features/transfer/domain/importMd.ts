import { normalizeWorkspace, parse } from "../../../../shared/frontmatter";
import { INDEX_MARK, okfText, readOkf } from "../../../../shared/okf";
import { fenceScanner } from "../../../../shared/fence";

/**
 * Markdown のファイル（1つずつ・zip）をページにする。Notion・Obsidian・このアプリの書き出しを想定。
 * ここは中身の変換だけで、ページを作るのと添付の保存は importFiles.ts
 */
export type SourceFile = { path: string; data: Uint8Array };
export type Draft = { title: string; body: string; folder: string | null; created?: number; path: string; oldId?: string };

/** サーバーが受け取れる大きさ（server/app.ts の MAX_BODY）より少し小さく */
const MAX = 1_900_000;
/** Notion はファイル名の後ろに、32文字の印を付ける */
const HASH = /[ _]([0-9a-f]{32})(?=\.[^.]+$|$)/i;
const NOTE = /\.(?:md|markdown|txt)$/i;
export const isNote = (path: string) => NOTE.test(path);

export const bare = (name: string) => name.replace(HASH, "").trim();
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const dirName = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** UTF-8 で読めなければ、昔の Windows の文字コードとみなす */
export function readText(data: Uint8Array): string {
  let s: string;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    s = new TextDecoder("shift_jis").decode(data);
  }
  return s.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
}

/** アプリが書き出す時に付ける項目。取り込む時は、ページの側の記録になるので本文に残さない */
const OURS = /^(?:title|generated|x-simple-note-.*)$/;

export function toDraft(file: SourceFile, into: string | null): Draft | null {
  const text = readText(file.data);
  if (text.length > MAX) throw new Error("大きすぎます");
  const okf = readOkf(text);
  if (okf && text.slice(0, okf.end).includes(INDEX_MARK)) return null; // 書き出しの目次
  const p = parse(text);
  let body = p.body.replace(/^\n+/, "");
  const name = bare(baseName(file.path).replace(NOTE, ""));
  let title = p.title ?? "";
  // Notion は、1行目に題名を見出しで書く
  const head = /^#\s+(.+?)\s*(?:\n+|$)/.exec(body);
  const same = (a: string, b: string) => a.replace(/[^\p{L}\p{N}]/gu, "") === b.replace(/[^\p{L}\p{N}]/gu, "");
  if (head?.[1] && (same(head[1], title || name) || HASH.test(baseName(file.path)))) {
    title ||= head[1];
    body = body.slice(head[0].length);
  }
  // 書かれた項目（種類・状態など）は落とさない
  const kept = okf?.entries.filter((e) => !OURS.test(e.key) && !["id", "folder", "pinned", "created"].includes(e.key)) ?? [];
  const worth = kept.some((e) => e.key !== "type") || (kept.length > 0 && !/^(?:ノート)?$/.test(okfText(okf, "type")));
  if (worth) body = `---\n${kept.flatMap((e) => e.lines).join("\n")}\n---\n${body}`;
  const folder = normalizeWorkspace([into, p.folder ?? dirName(file.path).split("/").map(bare).join("/")].filter(Boolean).join("/"));
  return { title: title || name || "無題", body, folder, created: p.created, path: file.path, oldId: p.id };
}

const LINK = /(!?\[(?:[^[\]]|\[[^\]]*\])*\]\()(<[^>\n]+>|(?:[^()\s]|\([^()\s]*\))+)((?:\s+"[^"\n]*")?\))/g;

/** 本文の中の、ほかのファイルへのリンクを書き換える。to は zip の中の場所を渡すと新しい行き先を返す（無ければそのまま） */
export function relink(body: string, path: string, to: (target: string) => string | null): string {
  const inFence = fenceScanner();
  return body
    .split("\n")
    .map((line) => {
      if (inFence(line) || !line.includes("](")) return line;
      return line.replace(LINK, (all, open: string, raw: string, close: string) => {
        const url = raw.replace(/^<|>$/g, "");
        if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(url)) return all;
        const cut = url.includes("#") ? url.indexOf("#") : url.length;
        const [file, anchor] = [url.slice(0, cut), url.slice(cut)];
        const next = to(resolve(path, file));
        return next ? open + next + anchor + close : all;
      });
    })
    .join("\n");
}

function resolve(from: string, url: string): string {
  let s = url;
  try {
    s = decodeURIComponent(url);
  } catch {
    /* そのまま */
  }
  if (s.startsWith("/")) return s;
  const out = dirName(from).split("/").filter(Boolean);
  for (const part of s.split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}
