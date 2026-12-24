/**
 * 検索欄（Ctrl+K）から名前で呼べる操作。今の画面で使える分だけを、持ち主の部品が出し入れする。
 * keys は別の呼び方（空白区切り）、hint は名前の横に淡く出す説明
 */
export type Command = { label: string; keys: string; hint?: string; run: () => void };

const sources = new Set<() => Command[]>();

/** 操作を足す。返り値を呼ぶと外れる。中身は検索欄を使う時に読むので、いつも今の状態のものが出る */
export function addCommands(get: () => Command[]) {
  sources.add(get);
  return () => void sources.delete(get);
}

/** 後から足された方（開いているページの操作）を先に */
export const allCommands = () => [...sources].reverse().flatMap((get) => get());
