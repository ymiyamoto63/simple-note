// 本文の全文検索。メインスレッドを止めないよう Web Worker で動かす。
// 30名規模（数千ページ・数MB〜数十MB）なら、正規化済みテキストの線形走査が索引より速く、
// 起動時の索引構築も索引分のメモリも要らない。1打鍵あたり数ms。
import { blankMarkup, type Snippet, snippetOf } from "../note/find";
import { type Finder, finder } from "../note/loose";
import { searchFold } from "../../shared/normalize";
import { type Filter, type ParsedQuery, matcher } from "../features/search/domain/query";

type Doc = Omit<SearchDoc, "body"> & { display: string; folded: string };
const docs = new Map<string, Doc>();

export type SearchDoc = { id: string; title: string; body: string; folder: string | null; updatedBy: string; updatedAt: number };
export type SearchHit = { id: string; title: string; snippet: string; matchStart: number; matchEnd: number; score: number; updatedAt: number; /** 見つかった行ごとの抜き書き。nth は最初の言葉の何番目の出現か */ places: Place[] };
export type Place = Snippet & { nth: number };
export type WorkerIn =
  | { type: "upsert"; docs: SearchDoc[] }
  | { type: "remove"; ids: string[] }
  | { type: "query"; reqId: number; terms: string[]; exclude: ParsedQuery["exclude"]; filter: Filter; limit: number };

function index(d: SearchDoc) {
  const { body, ...rest } = d;
  const display = blankMarkup(body.normalize("NFKC"));
  docs.set(d.id, { ...rest, display, folded: searchFold(display) });
}

const PLACES = 30;
/** 言葉の見つかった行（1行に1つ）の抜き書き */
function placesOf(d: Doc, find: Finder | undefined): Place[] {
  const out: Place[] = [];
  let end = -1;
  let nth = 0;
  for (let hit = find?.(d.folded, 0); hit && out.length < PLACES; hit = find?.(d.folded, hit.at + hit.length), nth++) {
    if (hit.at < end) continue; // 同じ行
    out.push({ ...snippetOf(d.display, hit.at, hit.length), nth });
    const line = d.folded.indexOf("\n", hit.at);
    end = line < 0 ? d.folded.length : line;
  }
  return out;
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
    const without = m.exclude.flatMap((t) => finder(t) ?? []);
    const hits: (Omit<SearchHit, "places" | keyof Snippet> & { doc: Doc })[] = [];
    for (const d of docs.values()) {
      if (!wanted(d)) continue;
      let score = 0;
      let ok = true;
      for (const t of terms) {
        const hit = t.find(d.folded, 0);
        if (!hit) {
          ok = false;
          break;
        }
        // 出現回数を数えて加点（上限あり）。打ったとおりの書き方があるページを、表記の揺れだけで合うページより上に出す
        let n = 0;
        for (let p: typeof hit | null = hit; p && n < 20; p = t.find(d.folded, p.at + p.length)) n++;
        score += n + (d.folded.includes(t.exact) ? 20 : 0);
      }
      if (!ok) continue;
      const title = without.length ? searchFold(d.title) : "";
      if (without.some((find) => find(d.folded, 0) || find(title, 0))) continue;
      hits.push({ id: d.id, title: d.title, score, updatedAt: d.updatedAt, doc: d });
    }
    // 同じくらい合うページは、新しい物を先に
    hits.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
    self.postMessage({ reqId: m.reqId, hits: hits.slice(0, m.limit).map(({ doc, ...h }): SearchHit => {
        const places = placesOf(doc, terms[0]?.find);
        const { snippet = "", matchStart = 0, matchEnd = 0 } = places[0] ?? {};
        return { ...h, snippet, matchStart, matchEnd, places };
      }), ms: performance.now() - t0 });
  }
};
