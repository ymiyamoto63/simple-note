import { diff3Merge, diffComm } from "node-diff3";

/** 行単位の 3-way merge。重ならなければ統合結果、同じ行がぶつかれば null */
export function merge3(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs) return mine;
  if (base === theirs) return mine;
  if (base === mine) return theirs;
  const parts = mergeParts(base, mine, theirs);
  return parts.every((p) => "ok" in p) ? joinParts(parts, []) : null;
}

/** 3-way merge の1区切り。mine と theirs は、同じ行がぶつかった所にそれぞれが書いた行 */
export type MergePart = { ok: string[] } | { mine: string[]; theirs: string[] };
/** ぶつかった所で、どちらの行を残すか */
export type Side = "mine" | "theirs" | "both";

/** ぶつかった所と、そうでない所（どちらの変更も入っている）に分ける */
export function mergeParts(base: string, mine: string, theirs: string): MergePart[] {
  return diff3Merge(mine.split("\n"), base.split("\n"), theirs.split("\n"), { excludeFalseConflicts: true }).map((r) => (r.conflict ? { mine: r.conflict.a, theirs: r.conflict.b } : { ok: r.ok ?? [] }));
}

/** ぶつかった所を、上から順に picks のとおりに選んで1つの本文にする。both は相手・自分の順に並べる */
export function joinParts(parts: MergePart[], picks: Side[]): string {
  let n = 0;
  return parts
    .flatMap((p) => {
      if ("ok" in p) return p.ok;
      const pick = picks[n++] ?? "mine";
      return pick === "both" ? [...p.theirs, ...p.mine] : p[pick];
    })
    .join("\n");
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

/** 差分のうち、変わった所から離れた行の並びをまとめる。around は変わった所の前後に残す行数 */
export function foldSame(diff: DiffLine[], around = 2): { hidden: boolean; lines: DiffLine[] }[] {
  const near = diff.map(() => false);
  diff.forEach((d, i) => {
    if (d.kind !== "same") near.fill(true, Math.max(0, i - around), i + around + 1);
  });
  const out: { hidden: boolean; lines: DiffLine[] }[] = [];
  diff.forEach((d, i) => {
    const hidden = !near[i];
    const last = out[out.length - 1];
    if (last?.hidden === hidden) last.lines.push(d);
    else out.push({ hidden, lines: [d] });
  });
  // 1行だけなら、隠しても短くならない
  return out.map((g) => (g.lines.length === 1 ? { ...g, hidden: false } : g));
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
