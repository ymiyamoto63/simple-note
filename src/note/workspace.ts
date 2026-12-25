import { byText } from "../../shared/collate";
import { ancestors, normalizeWorkspace } from "../../shared/frontmatter";
import type { Page } from "../../shared/types";

/**
 * ワークスペース = ディレクトリのようなページの置き場所。
 * どこに入っているかは各ページの folder（「開発/設計」のように / で入れ子）が決める。
 * ページが無くなっても残すため、名前の一覧と並び順だけを別に持つ（サーバーの workspaces 表、画面の state.workspaces）。kept はその一覧。
 */
export type WsNode = { name: string; path: string; children: WsNode[]; pages: Page[]; total: number; position: number | null };

/** Teams の会議の議事録を入れる所（サーバーの MEETING_FOLDER の既定と同じ） */
export const MINUTES_FOLDER = "議事録";

/** 「開発/設計」→「設計」 */
export const lastName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** 「開発/設計」→「開発」。一番上の段なら null */
export const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : null);

export const isUnder = (folder: string | null, ws: string) => !!folder && (folder === ws || folder.startsWith(ws + "/"));

type Placed = { position?: number | null };
/** 手で並べた物が先。どちらも並べていないか同じ位置なら 0 */
function byPosition(a: Placed, b: Placed): number {
  const [x, y] = [a.position ?? Infinity, b.position ?? Infinity];
  return x === y ? 0 : x < y ? -1 : 1;
}

/** ワークスペースの並び順。手で並べた物が先、残りは名前の順 */
export const byWsPlace = (a: Placed & { name: string }, b: Placed & { name: string }) => byPosition(a, b) || byText(a.name, b.name);

/** ページの並び順。手で並べた物が先、残りは名前の順 */
export const byPlace = (a: Page, b: Page) => byPosition(a, b) || byText(a.title || "無題", b.title || "無題");

/** 落とす位置。id のページ（ワークスペースなら、その名前）のすぐ上か、すぐ下 */
export type Spot = { id: string; after: boolean };

/** 位置の間がこれより詰まったら、番号を振り直す */
const MIN_GAP = 1e-6;

/**
 * moved を at の所に入れた時に、位置を書き換えるページと新しい位置。pages は移す先の今の並び。ワークスペースにも使う。
 * 書き換えは要る分だけにする。名前の順のままの所は、入れた所より上だけに位置を付け、下は名前の順のまま残す。
 */
export function reorder<T extends Placed & { id: string }>(pages: T[], moved: T[], at: Spot): Map<string, number> {
  const out = new Map<string, number>();
  const moving = new Set(moved.map((p) => p.id));
  const rest = pages.filter((p) => !moving.has(p.id));
  const i = rest.findIndex((p) => p.id === at.id);
  if (i < 0 || !moved.length) return out;
  const cut = at.after ? i + 1 : i;
  const list = [...rest.slice(0, cut), ...moved, ...rest.slice(cut)];
  if (list.length === pages.length && list.every((p, k) => p.id === pages[k]?.id)) return out;
  const old = list.map((p) => (moving.has(p.id) ? null : (p.position ?? null)));
  const placed = list.slice(0, Math.max(cut + moved.length, old.reduce<number>((n, v, k) => (v === null ? n : k + 1), 0)));
  let from = 0;
  while (from < placed.length) {
    if (typeof old[from] === "number") {
      from++;
      continue;
    }
    let to = from;
    while (to < placed.length && typeof old[to] !== "number") to++;
    const n = to - from;
    const above = old[from - 1] ?? null;
    const below = to < placed.length ? (old[to] ?? null) : null;
    const step = above !== null && below !== null ? (below - above) / (n + 1) : 1;
    if (step < MIN_GAP) return new Map(placed.map((p, k) => [p.id, k + 1]));
    const base = above ?? (below !== null ? below - n - 1 : 0);
    placed.slice(from, to).forEach((p, k) => out.set(p.id, base + step * (k + 1)));
    from = to;
  }
  return out;
}

/** ページと、残しておくワークスペースの一覧から木を作る。未分類のページは別に返す */
export function buildTree(pages: Iterable<Page>, kept: Iterable<string> = [], order: ReadonlyMap<string, number> = new Map()): { roots: WsNode[]; loose: Page[] } {
  const nodes = new Map<string, WsNode>();
  const roots: WsNode[] = [];
  const loose: Page[] = [];
  const nodeOf = (path: string): WsNode => {
    let n = nodes.get(path);
    if (n) return n;
    const parent = parentOf(path);
    n = { name: lastName(path), path, children: [], pages: [], total: 0, position: order.get(path) ?? null };
    nodes.set(path, n);
    (parent === null ? roots : nodeOf(parent).children).push(n);
    return n;
  };
  for (const p of pages) {
    if (!p.folder) {
      loose.push(p);
      continue;
    }
    nodeOf(p.folder).pages.push(p);
    for (const a of ancestors(p.folder)) nodeOf(a).total++;
  }
  for (const ws of kept) nodeOf(ws);
  for (const n of nodes.values()) {
    n.children.sort(byWsPlace);
    n.pages.sort(byPlace);
  }
  roots.sort(byWsPlace);
  loose.sort(byPlace);
  return { roots, loose };
}

/** paths のうち、ノートブック（ワークスペースをまとめて切り替える単位）。印が効くのは一番上の段だけで、中へ入れ子にするとただのワークスペースになる */
export const notebooksIn = (paths: string[], marked: ReadonlySet<string>) => paths.filter((ws) => parentOf(ws) === null && marked.has(ws));

/** すべてのワークスペースの名前（途中の段も含む）。入力欄の候補に使う */
export function allWorkspaces(pages: Iterable<Page>, kept: Iterable<string> = []): string[] {
  const set = new Set<string>();
  for (const p of pages) for (const a of ancestors(p.folder)) set.add(a);
  for (const ws of kept) for (const a of ancestors(ws)) set.add(a);
  return [...set].sort(byText);
}

/** ワークスペースの名前を変えた時の、ページの新しい置き場所。配下の入れ子も一緒に移る。対象外なら undefined */
export function movedFolder(folder: string | null, from: string, to: string): string | null | undefined {
  if (!folder || !isUnder(folder, from)) return undefined;
  return normalizeWorkspace(to + folder.slice(from.length));
}

/**
 * 名前の一覧が before から after に変わった時、無くなった ws の新しい名前。改名と移動は「外して足す」で届くので、足された名前から見分ける。
 * 中の段もそろって移った物だけを選び、いくつもある時は、ページの移り先（moved は [前, 今] の置き場所）で決める。消えただけなら null
 */
export function renamedTo(ws: string, before: ReadonlySet<string>, after: ReadonlySet<string>, moved: [string, string][] = []): string | null {
  if (!before.has(ws) || after.has(ws)) return null;
  const inside = [...before].filter((x) => isUnder(x, ws)).map((x) => x.slice(ws.length));
  const fits = [...after].filter((x) => !before.has(x) && (lastName(x) === lastName(ws) || parentOf(x) === parentOf(ws)) && inside.every((rest) => after.has(x + rest)));
  const only = (list: string[]) => (list.length === 1 ? (list[0] ?? null) : null);
  return only(fits) ?? only(fits.filter((x) => moved.some(([from, to]) => isUnder(from, ws) && to === x + from.slice(ws.length)))) ?? only(fits.filter((x) => lastName(x) === lastName(ws)));
}

/** ワークスペースを削除した時、配下のページを置き場所の外へ出さず一段上へ移す。 */
export function folderAfterWorkspaceDeletion(folder: string | null, ws: string): string | null | undefined {
  if (!folder || !isUnder(folder, ws)) return undefined;
  const parent = parentOf(ws);
  const rest = folder.slice(ws.length);
  if (!rest) return normalizeWorkspace(parent);
  return normalizeWorkspace((parent ?? "") + rest);
}

/**
 * ワークスペース ws を into の中（null は一番上の段）へドラッグした時の新しい名前。
 * 自分自身や自分の配下へは移せないので null。動かない時は ws のまま
 */
export function droppedInto(ws: string, into: string | null): string | null {
  if (into && isUnder(into, ws)) return into === ws ? ws : null;
  const name = lastName(ws);
  return into ? `${into}/${name}` : name;
}

/** ワークスペースのまとめ画面の URL と、その逆 */
export const summaryPath = (ws: string) => `/w/${ws.split("/").map(encodeURIComponent).join("/")}`;
export function summaryOf(path: string): string | null {
  if (!path.startsWith("/w/")) return null;
  try {
    return normalizeWorkspace(decodeURIComponent(path.slice(3)));
  } catch {
    return null; // 途中で切れた URL
  }
}
