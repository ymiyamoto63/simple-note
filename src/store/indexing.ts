import type { Page } from "../../shared/types";
import { indexDocs } from "./search";
import { state } from "./state";

export const toSearchDoc = (p: Page) => ({ id: p.id, title: p.title, body: p.body, folder: p.folder, updatedBy: p.updatedBy, updatedAt: p.updatedAt });
const indexQueue = new Set<string>();
let indexTimer: ReturnType<typeof setTimeout> | null = null;

export function indexSoon(p: Page) {
  indexQueue.add(p.id);
  if (indexTimer) return;
  indexTimer = setTimeout(() => {
    indexTimer = null;
    // 待っている間に消えたり、他の人の版に替わったりしていることがある
    indexDocs([...indexQueue].flatMap((id) => state.pages.get(id) ?? []).map(toSearchDoc));
    indexQueue.clear();
  }, 400);
}
