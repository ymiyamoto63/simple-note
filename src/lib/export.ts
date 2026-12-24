import { zipSync, strToU8 } from "fflate";
import type { Page } from "../../shared/types";
import { stampOf } from "./newNote";
import { dirFor, fileNameFor, serialize } from "../../shared/frontmatter";
import { okfDescription, okfIndex } from "../../shared/okf";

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
    files[name] = strToU8(serialize(p));
    list.push({ path: name, title: p.title, workspace: p.folder, description: okfDescription(p.body) });
  }
  files["index.md"] = strToU8(okfIndex(list));
  return files;
}

/** 手元の全ページを Markdown の zip にする（サーバーには問い合わせない） */
export function exportZip(pages: Iterable<Page>) {
  const files = bundle(pages);
  const zip = zipSync(files, { level: 6 });
  download(new Blob([zip as BlobPart], { type: "application/zip" }), `notes-${stampOf().slice(0, 10)}.zip`);
}

export function exportPage(p: Page) {
  download(new Blob([serialize(p)], { type: "text/markdown" }), fileNameFor(p.title));
}

function download(blob: Blob, name: string) {
  if (import.meta.env.VITE_DEMO === "1") {
    // Artifact の枠ではダウンロードが禁止されている
    window.dispatchEvent(new CustomEvent("demo-toast", { detail: "デモ版ではダウンロードできません（本番では .md / .zip で保存されます）" }));
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  // 文書に入れてからでないと、ブラウザによってはファイル名が使われない
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
