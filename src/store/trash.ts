import { connected } from "./connection";
import { toSearchDoc } from "./indexing";
import { applyRemote } from "./pull";
import { remoteP } from "./remote";
import { indexDocs } from "./search";
import { flushOutbox, flushing, forgetPage, scheduleFlush, trashItem } from "./send";
import { dropOutbox, notify, putOutbox, putPage, state } from "./state";

export async function deletePage(id: string) {
  const page = state.pages.get(id);
  if (!page) return;
  const edit = state.outbox.get(id);
  forgetPage(page);
  // まだ一度も保存していないページは、送らなければ済む（送っている最中だった分は sendOne が後始末する）
  if (page.etag === null) dropOutbox(id);
  else putOutbox(trashItem(page, edit));
  notify();
  if (page.etag === null) return;
  state.saveState = "pending";
  await flushOutbox();
}

export async function restorePage(id: string): Promise<string | null> {
  while (flushing) await new Promise((r) => setTimeout(r, 50)); // 削除を送っている最中なら、済むまで待つ
  // 削除がまだ届いていなければ、送るのをやめて手元で戻す
  const queued = state.outbox.get(id);
  if (queued?.trash) {
    const { page, edited } = queued.trash;
    putPage(page);
    if (edited) putOutbox({ ...queued, trash: undefined, rev: queued.rev + 1 });
    else dropOutbox(page.id);
    indexDocs([toSearchDoc(page)]);
    notify();
    scheduleFlush(0);
    return page.id;
  }
  const p = await connected().restore(id);
  if (!p) return null;
  if (state.outbox.get(p.id)?.trash) dropOutbox(p.id);
  applyRemote([p], [], { quiet: true });
  return p.id;
}

export const listTrash = () => remoteP.then((r) => r.listTrash());
export const purgePage = (id: string) => remoteP.then((r) => r.purge(id));
