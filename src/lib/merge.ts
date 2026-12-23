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

/** 変わった場所1か所。line は新しい本文の行番号（1始まり）、lines が 0 なら消えただけ（line の前で消えた） */
export type Spot = { line: number; lines: number };

/** a から b への変更を、続いている行ごとにまとめる。空行だけの増減は数えない */
export function changedSpots(a: string, b: string): { spots: Spot[]; added: number; removed: number } {
  const spots: Spot[] = [];
  let line = 1;
  let added = 0;
  let removed = 0;
  let cur: (Spot & { real: boolean }) | null = null;
  const close = () => {
    if (cur?.real) spots.push({ line: cur.line, lines: cur.lines });
    cur = null;
  };
  for (const d of lineDiff(a, b)) {
    if (d.kind === "same") {
      close();
      line++;
      continue;
    }
    const c: Spot & { real: boolean } = (cur ??= { line, lines: 0, real: false });
    const real = !!d.text.trim();
    c.real ||= real;
    if (d.kind === "add") {
      c.lines++;
      line++;
      if (real) added++;
    } else if (real) removed++;
  }
  close();
  return { spots, added, removed };
}
