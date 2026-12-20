import { diff3Merge, diffComm } from "node-diff3";

/** 行単位の 3-way merge。重ならなければ統合結果、同じ行がぶつかれば null */
export function merge3(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs) return mine;
  if (base === theirs) return mine;
  if (base === mine) return theirs;
  const regions = diff3Merge(mine.split("\n"), base.split("\n"), theirs.split("\n"), { excludeFalseConflicts: true });
  const out: string[] = [];
  for (const r of regions) {
    if (r.conflict) return null;
    out.push(...r.ok);
  }
  return out.join("\n");
}

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

export function lineDiff(a: string, b: string): DiffLine[] {
  const out: DiffLine[] = [];
  for (const c of diffComm(a.split("\n"), b.split("\n"))) {
    if (c.common) c.common.forEach((text) => out.push({ kind: "same", text }));
    else {
      c.buffer1.forEach((text) => out.push({ kind: "del", text }));
      c.buffer2.forEach((text) => out.push({ kind: "add", text }));
    }
  }
  return out;
}
