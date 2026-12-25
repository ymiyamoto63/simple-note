import type { Page } from "../../shared/types";
import { remoteP } from "./remote";
import type { ScreenError } from "./remote/types";

export const serverStatus = () => remoteP.then((r) => r.status?.() ?? null);
export const sendError = (e: ScreenError) => remoteP.then((r) => r.sendError?.(e));
export const listVersions = (p: Page) => remoteP.then((r) => r.versions(p));
export const versionContent = (p: Page, vid: string) => remoteP.then((r) => r.versionContent(p, vid));
