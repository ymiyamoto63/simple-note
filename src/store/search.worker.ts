// 本文の全文検索。メインスレッドを止めないよう Web Worker で動かす。
// 30名規模（数千ページ・数MB〜数十MB）なら、正規化済みテキストの線形走査が索引より速く、
// 起動時の索引構築も索引分のメモリも要らない。1打鍵あたり数ms。
import { blankMarkup } from "../note/find";
import { finder } from "../note/loose";
import { searchFold } from "../note/normalize";
import { type Filter, matcher } from "../features/search/domain/query";

type Doc = Omit<SearchDoc, "body"> & { display: string; folded: string };
const docs = new Map<string, Doc>();

export type SearchDoc = { id: string; title: string; body: string; folder: string | null; updatedBy: string; updatedAt: number };
export type SearchHit = { id: string; title: string; snippet: string; matchStart: number; matchEnd: number };
export type WorkerIn =
  | { type: "upsert"; docs: SearchDoc[] }
  | { type: "remove"; ids: string[] }
  | { type: "query"; reqId: number; terms: string[]; filter: Filter; limit: number };

function index(d: SearchDoc) {
  const { body, ...rest } = d;
  const display = blankMarkup(body.normalize("NFKC"));
  docs.set(d.id, { ...rest, display, folded: searchFold(display) });
}

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === "upsert") m.docs.forEach(index);
  else if (m.type === "remove") m.ids.forEach((id) => docs.delete(id));
  else if (m.type === "query") {
    const t0 = performance.now();
    const terms = m.terms.flatMap((t) => {
      const find = finder(t);
      return find ? [{ find, exact: searchFold(t) }] : [];
    });
    const wanted = matcher(m.filter);
    const hits: (SearchHit & { score: number })[] = [];
    for (const d of docs.values()) {
      if (!wanted(d)) continue;
      let first = -1;
      let firstLen = 0;
      let score = 0;
      let ok = true;
      for (const t of terms) {
        const hit = t.find(d.folded, 0);
        if (!hit) {
          ok = false;
          break;
        }
        if (first < 0) {
          first = hit.at;
          firstLen = hit.length;
        }
        // 出現回数を数えて加点（上限あり）。打ったとおりの書き方があるページを、表記の揺れだけで合うページより上に出す
        let n = 0;
        for (let p: typeof hit | null = hit; p && n < 20; p = t.find(d.folded, p.at + p.length)) n++;
        score += n + (d.folded.includes(t.exact) ? 20 : 0);
      }
      if (!ok) continue;
      let snippet = "";
      let ms = 0;
      let me = 0;
      if (first >= 0) {
        const from = Math.max(0, first - 30);
        const to = Math.min(d.display.length, first + firstLen + 60);
        snippet = (from > 0 ? "…" : "") + d.display.slice(from, to).replace(/\s+/g, " ");
        // 空白を詰めた分だけ位置をずらす
        const before = d.display.slice(from, first).replace(/\s+/g, " ");
        ms = before.length + (from > 0 ? 1 : 0);
        me = ms + d.display.slice(first, first + firstLen).replace(/\s+/g, " ").length;
      }
      hits.push({ id: d.id, title: d.title, snippet, matchStart: ms, matchEnd: me, score });
    }
    hits.sort((a, b) => b.score - a.score);
    self.postMessage({ reqId: m.reqId, hits: hits.slice(0, m.limit), ms: performance.now() - t0 });
  }
};
