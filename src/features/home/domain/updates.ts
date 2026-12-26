import type { Page } from "../../../../shared/types";
import { dayKey } from "../../../note/calendar";

/** ホームの「最近更新」の1行。同じ日に同じワークスペースで続いた更新は、1つにまとめる */
export type Update = { kind: "page"; page: Page } | { kind: "group"; key: string; folder: string; pages: Page[] };

/** これ以上なら1行にまとめる */
const GROUP_FROM = 4;

/** 新しい順のページを、多くても max 行にする。まとめた行は、一番新しいページの所に置く */
export function groupUpdates(pages: Page[], max: number): Update[] {
  const groups = new Map<string, Page[]>();
  const keyOf = (p: Page) => (p.folder ? `${dayKey(new Date(p.updatedAt))}/${p.folder}` : null);
  for (const p of pages) {
    const key = keyOf(p);
    if (key) groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const out: Update[] = [];
  const shown = new Set<string>();
  for (const page of pages) {
    if (out.length >= max) break;
    const key = keyOf(page);
    const same = key ? groups.get(key) : undefined;
    if (!key || !page.folder || !same || same.length < GROUP_FROM) out.push({ kind: "page", page });
    else if (!shown.has(key)) {
      shown.add(key);
      out.push({ kind: "group", key, folder: page.folder, pages: same });
    }
  }
  return out;
}
