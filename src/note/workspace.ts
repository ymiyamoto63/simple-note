import { byText } from "../../shared/collate";
import { normalizeWorkspace } from "../../shared/frontmatter";
import type { Page } from "../../shared/types";

/**
 * ワークスペース = ディレクトリのようなページの置き場所。
 * 実体は各ページの folder（「開発/設計」のように / で入れ子）だけで、別の表は持たない。
 * そのため、ページが1つも無いワークスペースは残らない（作る時に最初のページも作る）。
 */
export type WsNode = { name: string; path: string; children: WsNode[]; pages: Page[]; total: number };

/** Teams の会議の議事録を入れる所（サーバーの MEETING_FOLDER の既定と同じ） */
export const MINUTES_FOLDER = "議事録";

/** 「開発/設計」→「設計」 */
export const lastName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export const isUnder = (folder: string | null, ws: string) => !!folder && (folder === ws || folder.startsWith(ws + "/"));

/** 「開発/設計/API」→ ["開発", "開発/設計", "開発/設計/API"] */
export function ancestors(path: string | null): string[] {
  if (!path) return [];
  const parts = path.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

const byName = (a: { name: string }, b: { name: string }) => byText(a.name, b.name);

/** ページの一覧からワークスペースの木を作る。未分類のページは別に返す */
export function buildTree(pages: Iterable<Page>): { roots: WsNode[]; loose: Page[] } {
  const nodes = new Map<string, WsNode>();
  const roots: WsNode[] = [];
  const loose: Page[] = [];
  const nodeOf = (path: string): WsNode => {
    let n = nodes.get(path);
    if (n) return n;
    const i = path.lastIndexOf("/");
    n = { name: path.slice(i + 1), path, children: [], pages: [], total: 0 };
    nodes.set(path, n);
    if (i < 0) roots.push(n);
    else nodeOf(path.slice(0, i)).children.push(n);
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
  const title = (a: Page, b: Page) => byText(a.title || "無題", b.title || "無題");
  for (const n of nodes.values()) {
    n.children.sort(byName);
    n.pages.sort(title);
  }
  roots.sort(byName);
  loose.sort(title);
  return { roots, loose };
}

/** すべてのワークスペースの名前（途中の段も含む）。入力欄の候補に使う */
export function allWorkspaces(pages: Iterable<Page>): string[] {
  const set = new Set<string>();
  for (const p of pages) for (const a of ancestors(p.folder)) set.add(a);
  return [...set].sort(byText);
}

/** ワークスペースの名前を変えた時の、ページの新しい置き場所。配下の入れ子も一緒に移る。対象外なら undefined */
export function movedFolder(folder: string | null, from: string, to: string): string | null | undefined {
  if (!folder || !isUnder(folder, from)) return undefined;
  return normalizeWorkspace(to + folder.slice(from.length));
}

/** ワークスペースを削除した時、配下のページを置き場所の外へ出さず一段上へ移す。 */
export function folderAfterWorkspaceDeletion(folder: string | null, ws: string): string | null | undefined {
  if (!folder || !isUnder(folder, ws)) return undefined;
  const parent = ws.includes("/") ? ws.slice(0, ws.lastIndexOf("/")) : null;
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
