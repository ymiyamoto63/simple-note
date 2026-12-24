import type { Page } from "../../../shared/types";
import { fileNameFor, serialize } from "../../../shared/frontmatter";
import { downloadBlob } from "../../kit/download";
import { stampOf } from "../../note/newNote";
import { bundle } from "./domain/bundle";

/** 手元の全ページを Markdown の zip にする（サーバーには問い合わせない） */
export async function exportZip(pages: Iterable<Page>) {
  const files = bundle(pages);
  const { zipSync } = await import("fflate"); // 使う時だけ読み込む
  const zip = zipSync(files, { level: 6 });
  downloadBlob(new Blob([zip as BlobPart], { type: "application/zip" }), `notes-${stampOf().slice(0, 10)}.zip`);
}

export function exportPage(p: Page) {
  downloadBlob(new Blob([serialize(p)], { type: "text/markdown" }), fileNameFor(p.title));
}
