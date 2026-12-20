import type { SearchDoc, SearchHit, WorkerIn } from "./search.worker";
import SearchWorker from "./search.worker?worker&inline";

const worker = new SearchWorker();
let reqId = 0;
const waiting = new Map<number, (hits: SearchHit[]) => void>();
worker.onmessage = (e: MessageEvent<{ reqId: number; hits: SearchHit[] }>) => {
  waiting.get(e.data.reqId)?.(e.data.hits);
  waiting.delete(e.data.reqId);
};
const post = (m: WorkerIn) => worker.postMessage(m);

export const indexDocs = (docs: SearchDoc[]) => docs.length && post({ type: "upsert", docs });
export const removeDocs = (ids: string[]) => ids.length && post({ type: "remove", ids });

export type ParsedQuery = { terms: string[]; tags: string[]; folder: string | null; text: string };

/** 「#タグ」「in:フォルダ」を同じ入力欄で受け付ける */
export function parseQuery(q: string): ParsedQuery {
  const terms: string[] = [];
  const tags: string[] = [];
  let folder: string | null = null;
  for (const w of q.trim().split(/[\s　]+/)) {
    if (!w) continue;
    if (w.startsWith("#") && w.length > 1) tags.push(w.slice(1));
    else if (w.startsWith("in:") && w.length > 3) folder = w.slice(3);
    else terms.push(w);
  }
  return { terms, tags, folder, text: terms.join(" ") };
}

export function searchBodies(p: ParsedQuery, limit = 30): Promise<SearchHit[]> {
  const id = ++reqId;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    post({ type: "query", reqId: id, terms: p.terms, tags: p.tags, folder: p.folder, limit });
  });
}
