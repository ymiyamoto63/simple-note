import type { Page } from "../../shared/types";
import { withoutFile } from "../note/links";
import { editPage } from "./pages";
import { remoteP } from "./remote";
import { emitPage, state } from "./state";

export const pageFiles = (p: Page) => remoteP.then((r) => r.files?.(p) ?? []);

/** 添付を完全に消し、このページの本文のリンクを「消した」と分かる文字にする */
export async function removeFile(id: string, name: string) {
  await (await remoteP).removeFile?.(name);
  const p = state.pages.get(id);
  const body = p && withoutFile(p.body, name);
  if (!p || body === p.body) return;
  const next = editPage(id, { body });
  if (next) emitPage(next, true); // 開いている画面にも反映
}

export const uploadFile = (file: Blob, name: string) => remoteP.then((r) => r.upload(file, name));
export const fileUrl = (rel: string) => remoteP.then((r) => r.fileUrl(rel));
