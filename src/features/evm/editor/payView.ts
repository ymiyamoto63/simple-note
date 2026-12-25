import type { Pay } from "../domain/timesheet";

/** 実績表の右に足す金額の列と、どの単価を使ったかの一言。計算は domain/timesheet.ts の payOf */

const yenText = (n: number) => Math.round(n).toLocaleString("ja-JP");

export function payHead() {
  const th = document.createElement("th");
  th.className = "is-calc";
  th.textContent = "金額(円)";
  th.title = "時間 × 単価。単価表から計算で出した列（本文には書きません）";
  return th;
}

/** yen が無ければ「—」。空の行（filled でない）には何も出さない */
export function payCell(yen: number | undefined, filled: boolean, label = "") {
  const td = document.createElement("td");
  td.className = "is-calc";
  if (!filled) return td;
  if (label && yen !== undefined) {
    const small = document.createElement("span");
    small.className = "cm-agg-label";
    small.textContent = label;
    td.append(small, " ");
  }
  td.append(yen === undefined ? "—" : yenText(yen));
  return td;
}

export function payNote({ who, yen, standard, rows }: Pay & { who: string }) {
  const p = document.createElement("div");
  p.className = "cm-pay-note";
  if (yen === null) p.textContent = `金額を出すには、題名が「単価表」で終わるページに、ランクの単価と${who}さんのランクを書いてください`;
  else if (standard) p.textContent = `金額は標準単価（1時間 ${yenText(yen)}円）で計算しています。単価表に${who}さんのランクを書くと、そのランクの単価になります`;
  else p.textContent = `金額は、単価表の${who}さんの単価（1時間 ${yenText(yen)}円）で計算しています`;
  if (yen !== null && !rows.size) p.hidden = true;
  return p;
}
