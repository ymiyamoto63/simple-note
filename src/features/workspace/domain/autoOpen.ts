/** 左メニューで開いているワークスペース。auto は、ページを開いたために自動で開いた物（open の一部） */
export type Opened = { open: ReadonlySet<string>; auto: ReadonlySet<string> };

/**
 * ページを開いた時の開き方。need（そのページまでの段）を開き、前に自動で開いた物のうち要らなくなった所は閉じる。
 * 自分で開いた物は動かさない。keep なら閉じない（左メニューで押した時に、押した行が動かないように）
 */
export function follow({ open, auto }: Opened, need: string[], keep: boolean): Opened {
  const nextOpen = new Set(open);
  const nextAuto = new Set(auto);
  if (!keep) {
    for (const p of auto) {
      if (need.includes(p)) continue;
      nextAuto.delete(p);
      nextOpen.delete(p);
    }
  }
  for (const p of need) {
    if (nextOpen.has(p)) continue;
    nextOpen.add(p);
    nextAuto.add(p);
  }
  return { open: nextOpen, auto: nextAuto };
}
