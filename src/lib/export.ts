import { zipSync, strToU8 } from "fflate";
import type { Page } from "../../shared/types";
import { stampOf } from "./newNote";
import { dirFor } from "../../shared/frontmatter";

const safe = (s: string) => (s || "無題").replace(/[\\/:*?"<>|\n\r\t]/g, "_").slice(0, 80);

function frontMatter(p: Page) {
  const lines = ["---", `title: ${JSON.stringify(p.title)}`, `id: ${p.id}`];
  if (p.folder) lines.push(`folder: ${JSON.stringify(p.folder)}`);
  lines.push(`updated: ${new Date(p.updatedAt).toISOString()}`, "---", "");
  return lines.join("\n");
}

/** 手元の全ページを Markdown の zip にする（サーバーには問い合わせない） */
export function exportZip(pages: Iterable<Page>) {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  for (const p of pages) {
    const dir = dirFor(p.folder); // ワークスペースの入れ子はフォルダの入れ子に
    let name = `${dir}${safe(p.title)}.md`;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${dir}${safe(p.title)} (${i}).md`;
    used.add(name.toLowerCase()); // Windows は大文字小文字を区別しない
    files[name] = strToU8(frontMatter(p) + p.body);
  }
  const zip = zipSync(files, { level: 6 });
  download(new Blob([zip as BlobPart], { type: "application/zip" }), `notes-${stampOf().slice(0, 10)}.zip`);
}

export function exportPage(p: Page) {
  download(new Blob([frontMatter(p) + p.body], { type: "text/markdown" }), `${safe(p.title)}.md`);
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
