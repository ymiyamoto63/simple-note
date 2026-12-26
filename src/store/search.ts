import type { SearchDoc, SearchHit, WorkerIn } from "./search.worker";
import type { ParsedQuery } from "../features/search/domain/query";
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

export { parseQuery, type ParsedQuery } from "../features/search/domain/query";

export function searchBodies(p: ParsedQuery, limit = 30): Promise<SearchHit[]> {
  const id = ++reqId;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    post({ type: "query", reqId: id, terms: p.terms, exclude: p.exclude, filter: { folder: p.folder, by: p.by, updated: p.updated }, limit });
  });
}
