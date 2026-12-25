import type { Page } from "../../shared/types";
import { remoteP } from "./remote";
import type { ScreenError } from "./remote/types";

/** 読んだ確認を頼める人の候補（アカウントのある人と、ページを書いたことのある人）。つながらなければ空 */
export const usedNames = () => remoteP.then((r) => r.names?.() ?? []).catch(() => [] as string[]);
export const serverStatus = () => remoteP.then((r) => r.status?.() ?? null);
export const sendError = (e: ScreenError) => remoteP.then((r) => r.sendError?.(e));
export const listVersions = (p: Page) => remoteP.then((r) => r.versions(p));
export const versionContent = (p: Page, vid: string) => remoteP.then((r) => r.versionContent(p, vid));
export const fetchReads = () => remoteP.then((r) => r.reads());
export const sendAskRead = (pageId: string, names: string[] | null) => remoteP.then((r) => r.askRead(pageId, names));
export const sendMarkRead = (pageId: string, on: boolean) => remoteP.then((r) => r.markRead(pageId, on));
