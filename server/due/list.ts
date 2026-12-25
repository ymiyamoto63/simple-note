import { daysLeft, dueOf, withoutDue } from "../../shared/due.ts";
import { workday } from "../../shared/holiday.ts";
import { ownerFinder } from "../../shared/people.ts";
import { pageOwners, taskPages, tasksOf } from "../../shared/tasks.ts";
import type { Page } from "../../shared/types.ts";

export type DueItem = { text: string; page: Pick<Page, "id" | "title">; at: Date; owners: string[] };
export type DueList = { today: DueItem[]; next: DueItem[]; over: DueItem[]; until: Date };

const move = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** 今日知らせるもの。過ぎた物は翌営業日に1回と、その後は週の最初の営業日だけ（毎日呼ぶと読まれなくなる） */
export function dueList(all: Page[], people: string[], now: Date): DueList {
  const until = workday(move(now, 1), 1);
  const before = workday(move(now, -1), -1);
  // 今週の月曜から昨日までに営業日が無ければ、今日が週の最初
  const firstOfWeek = +before < +move(now, 1 - (now.getDay() || 7));
  const list: DueList = { today: [], next: [], over: [], until };
  const find = ownerFinder(people);
  for (const page of taskPages(all)) {
    const ownersOf = pageOwners(page.body, find);
    for (const t of tasksOf(page)) {
      const at = dueOf(t.text, now)?.at;
      if (!at) continue;
      const left = daysLeft(at, now);
      const to = left === 0 ? list.today : left > 0 ? (+at <= +until ? list.next : null) : firstOfWeek || +at >= +before ? list.over : null;
      to?.push({ text: withoutDue(t.text, now), page, at, owners: ownersOf(t.raw) });
    }
  }
  for (const items of [list.today, list.next, list.over]) items.sort((a, b) => +a.at - +b.at);
  return list;
}
