import type { Page } from "../../../../shared/types";
import { dirFor, fileNameFor, serialize } from "../../../../shared/frontmatter";
import { okfDescription, okfIndex } from "../../../../shared/okf";

const bytes = (s: string) => new TextEncoder().encode(s);

/** 全ページを OKF の一式（1ページ = 1ファイル、いちばん上に index.md）にする */
export function bundle(pages: Iterable<Page>) {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  const list: Parameters<typeof okfIndex>[0] = [];
  for (const p of pages) {
    const dir = dirFor(p.folder); // ワークスペースの入れ子はフォルダの入れ子に
    const file = fileNameFor(p.title);
    let name = dir + file;
    // Windows では大文字と小文字だけが違うファイルを並べて置けない
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${dir}${file.replace(/\.md$/, "")} (${i}).md`;
    used.add(name.toLowerCase());
    files[name] = bytes(serialize(p));
    list.push({ path: name, title: p.title, workspace: p.folder, description: okfDescription(p.body) });
  }
  files["index.md"] = bytes(okfIndex(list));
  return files;
}
