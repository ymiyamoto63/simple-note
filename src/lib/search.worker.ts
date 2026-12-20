// 本文の全文検索。メインスレッドを止めないよう Web Worker で動かす。
// 30名規模（数千ページ・数MB〜数十MB）なら、正規化済みテキストの線形走査が索引より速く、
// 起動時の索引構築も索引分のメモリも要らない。1打鍵あたり数ms。
import { fold } from "./normalize";

type Doc = { id: string; title: string; display: string; folded: string; tags: string[]; folder: string | null };
const docs = new Map<string, Doc>();

export type SearchDoc = { id: string; title: string; body: string; tags: string[]; folder: string | null };
export type SearchHit = { id: string; title: string; snippet: string; matchStart: number; matchEnd: number };
export type WorkerIn =
  | { type: "upsert"; docs: SearchDoc[] }
  | { type: "remove"; ids: string[] }
  | { type: "query"; reqId: number; terms: string[]; tags: string[]; folder: string | null; limit: number };

function index(d: SearchDoc) {
  // HTML タグ（トグルの <details> 等）は同じ長さの空白に置き換え、検索にもスニペットにも出さない
  // リンクや画像の URL 部分も同様に隠す（"[文字](/p/ID)" の "(/p/ID)"）
  const blank = (m: string) => " ".repeat(m.length);
  const display = d.body
    .normalize("NFKC")
    .replace(/<\/?[a-zA-Z][^>\n]*>/g, blank)
    .replace(/\]\([^)\n]*\)/g, (m) => "]" + blank(m.slice(1)));
  docs.set(d.id, { id: d.id, title: d.title, display, folded: fold(display), tags: d.tags.map(fold), folder: d.folder ? fold(d.folder) : null });
}

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === "upsert") m.docs.forEach(index);
  else if (m.type === "remove") m.ids.forEach((id) => docs.delete(id));
  else if (m.type === "query") {
    const t0 = performance.now();
    const terms = m.terms.map(fold).filter(Boolean);
    const tags = m.tags.map(fold);
    const folder = m.folder ? fold(m.folder) : null;
    const hits: (SearchHit & { score: number })[] = [];
    for (const d of docs.values()) {
      if (folder && d.folder !== folder) continue;
      if (tags.length && !tags.every((t) => d.tags.some((x) => x.startsWith(t)))) continue;
      let first = -1;
      let firstLen = 0;
      let score = 0;
      let ok = true;
      for (const t of terms) {
        const at = d.folded.indexOf(t);
        if (at < 0) {
          ok = false;
          break;
        }
        if (first < 0) {
          first = at;
          firstLen = t.length;
        }
        // 出現回数を数えて加点（上限あり）
        let n = 0;
        for (let p = at; p >= 0 && n < 20; p = d.folded.indexOf(t, p + t.length)) n++;
        score += n;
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
