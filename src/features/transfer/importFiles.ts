import { ulid } from "../../../shared/ulid";
import type { Page } from "../../../shared/types";
import { isNote, type Draft, relink, type SourceFile, toDraft } from "./domain/importMd";
import { createPage, deletePage, recordUndo } from "../../store";
import { uploadFile } from "../files/upload";

/** 広げた時の合計。これより大きい zip は、ブラウザのメモリに載らない */
const MAX_ZIP = 500 * 1024 * 1024;
const JUNK = /(?:^|\/)(?:__MACOSX\/|\.)|(?:^|\/)(?:Thumbs\.db|desktop\.ini)$/i;

export type ImportResult = { pages: Page[]; skipped: string[]; undo: () => Promise<void> };

async function unzip(data: Uint8Array, depth = 0): Promise<SourceFile[]> {
  const { unzipSync } = await import("fflate");
  let total = 0;
  const files = unzipSync(data, {
    filter: (f) => {
      if (f.name.endsWith("/") || JUNK.test(f.name)) return false;
      total += f.originalSize;
      if (total > MAX_ZIP) throw new Error("zip が大きすぎます（広げて500MBまで）");
      return true;
    },
  });
  const out: SourceFile[] = [];
  for (const [path, bytes] of Object.entries(files)) {
    // Notion は、書き出した zip をもう一度 zip に入れる
    if (/\.zip$/i.test(path) && depth < 2) out.push(...(await unzip(bytes, depth + 1)));
    else out.push({ path: path.replace(/\\/g, "/"), data: bytes });
  }
  return out;
}

/** Markdown のファイルと zip を、into の中のページにする */
export async function importFiles(list: File[], into: string | null): Promise<ImportResult> {
  const files: SourceFile[] = [];
  for (const f of list) {
    const data = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name)) files.push(...(await unzip(data)));
    else files.push({ path: f.name, data });
  }
  const skipped: string[] = [];
  const drafts: Draft[] = [];
  for (const f of files) {
    if (!isNote(f.path)) continue;
    try {
      const d = toDraft(f, into);
      if (d) drafts.push(d);
    } catch {
      skipped.push(f.path);
    }
  }
  // 互いのリンクを張り替えるため、先に題名だけでページの ID を決める
  const pages = drafts.map((d) => ({ draft: d, id: "" }));
  const others = new Map(files.filter((f) => !isNote(f.path)).map((f) => [f.path, f]));
  const uploaded = new Map<string, string>();
  const used = new Set<string>();
  // 本文で使っている画像・添付だけを保存する
  for (const { draft } of pages) {
    const wanted: string[] = [];
    relink(draft.body, draft.path, (t) => (others.has(t) && wanted.push(t), null));
    for (const path of wanted) {
      used.add(path);
      const file = others.get(path);
      if (!file || uploaded.has(path)) continue;
      const name = path.slice(path.lastIndexOf("/") + 1);
      try {
        const { url } = await uploadFile(new File([file.data as BlobPart], name, { type: mimeOf(name) }));
        uploaded.set(path, url);
      } catch {
        skipped.push(path);
      }
    }
  }
  const byPath = new Map<string, string>();
  const byOldId = new Map<string, string>();
  for (const p of pages) {
    p.id = ulid();
    byPath.set(p.draft.path, p.id);
    if (p.draft.oldId) byOldId.set(p.draft.oldId, p.id);
  }
  const made = pages.map(({ draft, id }) =>
    createPage({
      id,
      title: draft.title,
      folder: draft.folder,
      createdAt: draft.created,
      body: relink(draft.body, draft.path, (t) => {
        const old = /^\/p\/(\w+)$/.exec(t)?.[1];
        const page = old ? byOldId.get(old) : byPath.get(t);
        return page ? `/p/${page}` : (uploaded.get(t) ?? null);
      }),
    }),
  );
  skipped.push(...[...others.keys()].filter((p) => !used.has(p)));
  let ids = made.map((p) => p.id);
  const undo = async () => {
    await Promise.all(ids.map((id) => deletePage(id)));
    ids = [];
  };
  if (made.length) recordUndo({ undo, redo: () => void (ids = made.map((p) => createPage({ title: p.title, body: p.body, folder: p.folder, createdAt: p.createdAt }).id)) });
  return { pages: made, skipped, undo };
}

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml", pdf: "application/pdf" };
const mimeOf = (name: string) => MIME[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";
