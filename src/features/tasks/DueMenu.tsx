import { useState } from "preact/hooks";
import { useDismiss } from "../../kit/useDismiss";
import { daysLeft, dueChoices, dueLabel } from "./domain/due";

const WEEK = "日月火水木金土";
const two = (n: number) => String(n).padStart(2, "0");
const forInput = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** 期限。押すと、営業日の候補か日付から選び直せる */
export function DueMenu({ due, what, onPick }: { due: Date | null; what: string; onPick: (at: Date | null) => void }) {
  const [open, setOpen] = useState(false);
  useDismiss(open, () => setOpen(false), ".due-wrap.is-open");
  const now = new Date();
  const left = due ? daysLeft(due, now) : null;
  const pick = (at: Date | null) => {
    setOpen(false);
    if (+(at ?? 0) !== +(due ?? 0)) onPick(at);
  };
  return (
    <span class={"due-wrap" + (open ? " is-open" : "")}>
      <button
        type="button"
        class={"task-due" + (left === null ? " is-none" : left < 0 ? " is-over" : left <= 1 ? " is-soon" : "")}
        aria-expanded={open}
        aria-label={due ? `「${what}」の期限 ${dueLabel(due, now)}。押すと変えられます` : `「${what}」に期限を付ける`}
        title={due ? "期限を変える" : "期限を付ける"}
        onClick={() => setOpen(!open)}
      >
        {due ? dueLabel(due, now) : "期限"}
      </button>
      {open && (
        <div class="menu due-menu">
          {dueChoices(now).map((c) => (
            <button key={+c.at} type="button" title={c.note} onClick={() => pick(c.at)}>
              {c.label}
              <span class="muted">
                {c.at.getMonth() + 1}/{c.at.getDate()}（{WEEK[c.at.getDay()]}）
              </span>
            </button>
          ))}
          <label>
            日付で選ぶ
            <input
              type="date"
              value={due ? forInput(due) : ""}
              onChange={(e) => {
                const [y, m, d] = e.currentTarget.value.split("-").map(Number);
                // キーで打っている途中（0002年など）は待つ
                if (y && y > 1999 && m && d) pick(new Date(y, m - 1, d));
              }}
            />
          </label>
          {due && (
            <button type="button" onClick={() => pick(null)}>
              期限をなくす
            </button>
          )}
        </div>
      )}
    </span>
  );
}
