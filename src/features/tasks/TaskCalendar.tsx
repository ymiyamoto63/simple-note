import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { dayKey, monthWeeks } from "../../note/calendar";
import { daysLeft } from "../../../shared/due";
import { holidayName } from "../../../shared/holiday";
import { Icon } from "../../kit/icons";

const WEEK = "日月火水木金土";
const MAX = 3;

/** やることの期限を月ごとに見る。日を押すと、その日の分が下に並ぶ */
export function TaskCalendar<T extends { due: Date; text: string; done: boolean }>({ items, undated, row }: { items: T[]; undated: number; row: (item: T) => ComponentChildren }) {
  const now = new Date();
  const today = dayKey(now);
  const [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const [picked, setPicked] = useState(today);
  const byDay = useMemo(() => {
    const m = new Map<string, T[]>();
    for (const x of items) m.set(dayKey(x.due), [...(m.get(dayKey(x.due)) ?? []), x]);
    return m;
  }, [items]);
  const move = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const goToday = () => {
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    setPicked(today);
  };
  const [y = 0, m = 1, d = 1] = picked.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  const list = byDay.get(picked) ?? [];
  const before = items.filter((x) => !x.done && daysLeft(x.due, now) < 0 && x.due < month).length;
  return (
    <div class="calendar">
      <div class="calendar-head">
        <h2 aria-live="polite">
          {month.getFullYear()}年{month.getMonth() + 1}月
        </h2>
        <button class="icon" aria-label="前の月" title="前の月" onClick={() => move(-1)}>
          <Icon name="back" />
        </button>
        <button class="icon" aria-label="次の月" title="次の月" onClick={() => move(1)}>
          <Icon name="chevron" />
        </button>
        <button class="ghost small" onClick={goToday}>
          今日
        </button>
        <span class="muted">{[before > 0 && `前の月までの期限切れ ${before}件`, undated > 0 && `期限なし ${undated}件は「一覧」に出ます`].filter(Boolean).join("・")}</span>
      </div>
      <div class="calendar-grid">
        {[...WEEK].map((w) => (
          <span key={w} class="calendar-week">
            {w}
          </span>
        ))}
        {monthWeeks(month.getFullYear(), month.getMonth())
          .flat()
          .map((date) => {
            const key = dayKey(date);
            const here = byDay.get(key) ?? [];
            const left = here.filter((x) => !x.done);
            const holiday = holidayName(date);
            const cls = ["calendar-day", date.getMonth() !== month.getMonth() && "is-out", (date.getDay() === 0 || holiday) && "is-holiday", key === today && "is-today", key === picked && "is-picked", left.length > 0 && daysLeft(date, now) < 0 && "is-over"].filter(Boolean).join(" ");
            return (
              <button key={key} class={cls} aria-pressed={key === picked} aria-label={`${date.getMonth() + 1}月${date.getDate()}日${holiday ? ` ${holiday}` : ""} ${here.length}件`} title={holiday ?? undefined} onClick={() => setPicked(key)}>
                <span class="calendar-date">{date.getDate()}</span>
                {here.slice(0, here.length > MAX ? MAX - 1 : MAX).map((x, i) => (
                  <span key={i} class={"calendar-item" + (x.done ? " is-done" : "")}>
                    {x.text}
                  </span>
                ))}
                {here.length > MAX && <span class="calendar-more">ほか{here.length - MAX + 1}件</span>}
                {here.length > 0 && <span class="calendar-count">{here.length}</span>}
              </button>
            );
          })}
      </div>
      <section>
        <h2>
          {day.getMonth() + 1}月{day.getDate()}日（{[WEEK[day.getDay()], holidayName(day)].filter(Boolean).join("・")}）
        </h2>
        {list.length ? list.map(row) : <p class="muted">この日が期限のやることはありません。</p>}
      </section>
    </div>
  );
}
