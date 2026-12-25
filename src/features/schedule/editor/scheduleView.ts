import { addDays, dayWidth, type Schedule, type ScheduleRow, ticks } from "../domain/schedule";
import { daysLeft } from "../../../../shared/due";

const el = (cls: string, text = "") => {
  const e = document.createElement("div");
  e.className = cls;
  e.textContent = text;
  return e;
};
const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;

function describe(r: ScheduleRow) {
  if (r.bad) return "日付を確認してください（読めない日付か、終了が開始より前）";
  const span = r.from && r.to ? (+r.from === +r.to ? md(r.from) : `${md(r.from)}〜${md(r.to)}`) : "日付なし";
  const done = r.badActual ? "実績の日付を確認してください" : r.actual ? `実績 ${md(r.actual.from)}〜${r.actual.open ? "" : md(r.actual.to)}` : "";
  return [r.name, span, done, r.who, r.progress === null ? "" : `${r.progress}%`, r.late ? "遅れ" : ""].filter(Boolean).join("　");
}

/** 予定表を描く。各行の data-row は readSchedule に渡した行の番号 */
export function drawSchedule(s: Schedule, now = new Date()): HTMLElement {
  const px = dayWidth(s.days);
  const x = (d: Date) => daysLeft(d, s.from) * px;
  const root = el("cm-schedule");
  // 右端の「1/29」「60% 遅れ」が切れないよう、少し余分に取る
  root.style.setProperty("--w", `${s.days * px + 48}px`);

  const head = el("cm-sch-row cm-sch-head");
  const scale = el("cm-sch-line");
  head.append(el("cm-sch-name"), scale);
  const back = el("cm-sch-back");
  for (const t of ticks(s, px)) {
    if (t.label) {
      const label = el("cm-sch-tick" + (t.month ? " is-month" : ""), t.label);
      label.style.left = `${t.at * px}px`;
      scale.append(label);
    }
    const line = el("cm-sch-grid" + (t.month ? " is-month" : ""));
    line.style.left = `${t.at * px}px`;
    back.append(line);
  }
  // 土日。細かすぎて見えない長さの予定では出さない
  if (px >= 6)
    for (let i = 0; i < s.days; i++) {
      const day = addDays(s.from, i).getDay();
      if (day !== 0 && day !== 6) continue;
      const off = el("cm-sch-off");
      off.style.left = `${i * px}px`;
      off.style.width = `${px}px`;
      back.append(off);
    }
  const today = daysLeft(now, s.from);
  if (today >= 0 && today < s.days) {
    const line = el("cm-sch-today");
    line.style.left = `${(today + 0.5) * px}px`;
    line.title = "今日";
    back.append(line);
    root.dataset.today = String(today * px);
  }

  const body = el("cm-sch-body");
  body.append(back);
  for (const r of s.rows) {
    const row = el(`cm-sch-row is-${r.kind}` + (r.late ? " is-late" : "") + (r.bad ? " is-bad" : "") + (r.progress === 100 ? " is-done" : ""));
    row.dataset.row = String(r.index);
    row.title = `${describe(r)}\nクリックで表に戻って直す`;
    const name = el("cm-sch-name");
    name.style.paddingLeft = `${8 + Math.min(r.depth, 4) * 14}px`;
    name.append(el("cm-sch-title", r.name));
    if (r.who) name.append(el("cm-sch-who", r.who));
    const line = el("cm-sch-line");
    if (r.bad) line.append(el("cm-sch-note", "日付を確認"));
    else if (r.from && r.to) {
      const left = x(r.from);
      const width = x(r.to) + px - left;
      const bar = el("cm-sch-bar");
      if (r.kind === "milestone") bar.style.left = `${left + px / 2}px`;
      else {
        bar.style.left = `${left}px`;
        bar.style.width = `${Math.max(width, 3)}px`;
        if (r.kind === "task" && r.progress) {
          const fill = el("cm-sch-fill");
          fill.style.width = `${r.progress}%`;
          bar.append(fill);
        }
      }
      line.append(bar);
      const text = r.kind === "milestone" ? md(r.to) : r.kind === "task" ? [r.progress === null ? "" : `${r.progress}%`, r.late ? "遅れ" : ""].filter(Boolean).join(" ") : "";
      if (text) {
        const note = el("cm-sch-note", text);
        // 実績の線が計画より長い時は、その右に出す
        const right = r.actual ? x(r.actual.to) + px : 0;
        note.style.left = `${Math.max(r.kind === "milestone" ? left + px / 2 + 12 : left + width + 6, right + 6)}px`;
        line.append(note);
      }
    }
    if (r.actual) {
      const done = el("cm-sch-actual" + (r.actual.open ? " is-open" : ""));
      done.style.left = `${x(r.actual.from)}px`;
      done.style.width = `${Math.max(x(r.actual.to) + px - x(r.actual.from), 3)}px`;
      line.append(done);
    }
    row.append(name, line);
    body.append(row);
  }
  root.append(head, body);
  return root;
}
