import type { Page } from "../../../../shared/types";

const SEPARATOR = /^[\s_・:：/／|｜\-－–—]+/;

/** 題名が、置いてあるワークスペース（上の段も含む）の名前で始まっていれば、その後ろ。続く区切りが無ければ、別の言葉の一部かもしれないので省かない */
function restOf(title: string, folder: string): string {
  // 「在庫/在庫 管理」のように重なる時は、長く一致する名前を省く
  for (const name of folder.split("/").sort((a, b) => b.length - a.length)) {
    if (!title.startsWith(name)) continue;
    const rest = title.slice(name.length);
    const at = SEPARATOR.exec(rest)?.[0].length ?? 0;
    if (at && rest.length > at) return rest.slice(at);
  }
  return title;
}

/** 同じワークスペースに並べる題名。省くと同じ名前になる物は、省かずに出す */
export function shortTitles(pages: Pick<Page, "id" | "title" | "folder">[]): Map<string, string> {
  const short = pages.map((p) => ({ id: p.id, title: p.title, rest: p.folder ? restOf(p.title, p.folder) : p.title }));
  const count = new Map<string, number>();
  for (const { rest } of short) count.set(rest, (count.get(rest) ?? 0) + 1);
  return new Map(short.map(({ id, title, rest }) => [id, count.get(rest) === 1 ? rest : title]));
}
