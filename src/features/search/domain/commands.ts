import { searchFold } from "../../../../shared/normalize";

const SHOW = 4;

/**
 * 打った文字で始まる名前（か別の呼び方）の操作。ページを探す邪魔をしないよう、途中の一致やあいまいな一致では出さない。
 * 1文字では多くの操作に当たるので、2文字から
 */
export function findCommands<T extends { label: string; keys: string }>(text: string, all: T[]): T[] {
  const q = searchFold(text.trim());
  if (q.length < 2) return [];
  const starts = (s: string) => searchFold(s).startsWith(q);
  const byLabel = all.filter((c) => starts(c.label));
  return [...byLabel, ...all.filter((c) => !byLabel.includes(c) && c.keys.split(" ").some(starts))].slice(0, SHOW);
}
