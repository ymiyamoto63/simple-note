import { daysLeft } from "../../../../shared/due";
import { addDays } from "../../schedule/domain/schedule";
import { type EvmRow, isOff, plannedShare, totalOf } from "./evm";
import type { Point } from "./record";

/**
 * 推移のグラフの予測線。「これまで全体の調子」が最後まで続くとして、最後の記録から先を引く。
 * - 進み：終わった分（EV）が、計画では何営業日目に当たるかを見る。かかった営業日との比を今までの速さとし、残りの計画をその速さでたどる
 *   （SPI は終わりに近づくと、遅れていても 1 に戻っていくので、日程の予測には使わない）
 * - 工数：残りも今までの CPI でかかるとする。完了の時の値は EAC と同じになる
 */
export type Forecast = {
  /** 最後の記録から、完了の見込みか計画の終わりの、遅い方まで */
  points: Point[];
  /** 完了の見込み日 */
  end: Date;
  /** 計画の終わり */
  planEnd: Date;
  /** 計画の合計と、完了の時の見込み */
  bac: number;
  eac: number;
  /** 計画の終わりより何日遅いか。早ければマイナス */
  late: number;
};

const MIN_DONE = 0.1;
const MAX_DAYS = 2500;

/** last は最後の記録。引けない時は、その訳。もう終わっていれば null */
export function forecast(rows: EvmRow[], last: Point, money: boolean): Forecast | { why: string } | null {
  const tasks = rows.filter((r) => r.kind === "task");
  const { bac } = totalOf(rows, money);
  if (money && tasks.some((t) => !t.money)) return { why: "単価の分からない作業があるので、金額の予測を出せません" };
  if (!bac) return null;
  const planned = tasks.flatMap((t) => {
    const plan = (money ? t.money : t.effort)?.bac ?? 0;
    return plan ? [{ plan, span: t.span }] : [];
  });
  const dated = planned.flatMap(({ plan, span }) => (span ? [{ plan, ...span }] : []));
  const [first] = dated;
  if (!first || dated.length < planned.length) return { why: "計画の日付が無いか、読めない作業があるので、予測を出せません" };
  if (last.ev >= bac * 0.9999) return null;
  if (last.ev < bac * MIN_DONE) return { why: "進捗が全体の10%になると、予測の線が出ます" };
  if (last.ac <= 0) return { why: "実績工数が入ると、予測の線が出ます" };

  const start = dated.reduce((a, t) => (t.from < a ? t.from : a), first.from);
  const planEnd = dated.reduce((a, t) => (t.to > a ? t.to : a), first.to);
  if (last.day < start) return { why: "計画の開始より前の記録なので、予測を出せません" };
  if (daysLeft(planEnd, start) > MAX_DAYS * 1.4) return { why: "計画の期間が長すぎるので、予測を出せません" };

  // 計画の線。i 営業日目の終わりの値を curve[i] に入れる
  const planAt = (d: Date) => dated.reduce((n, t) => n + t.plan * plannedShare(t.from, t.to, d), 0);
  const counts = (d: Date) => !isOff(d) || +d === +planEnd;
  const curve = [0];
  let spent = 0;
  for (let d = start; d <= planEnd || d <= last.day; d = addDays(d, 1)) {
    if (!counts(d)) continue;
    if (d <= last.day) spent++;
    if (d <= planEnd) curve.push(planAt(d));
  }
  const total = curve.length - 1;
  const valueAt = (i: number) => {
    if (i >= total) return bac;
    const n = Math.floor(i);
    const [a, b] = [curve[n] ?? 0, curve[n + 1] ?? bac];
    return a + (b - a) * (i - n);
  };

  // 終わった分は、計画では何日目に当たるか。計画に休止の期間があって幅がある時は、今日に近い方
  const tiny = bac * 1e-9;
  const next = curve.findIndex((v) => v >= last.ev - tiny);
  const [low, high] = [curve[next - 1] ?? 0, curve[next] ?? bac];
  const early = high > low ? next - 1 + Math.min(1, (last.ev - low) / (high - low)) : next;
  const latest = curve.filter((v) => v <= last.ev + tiny).length - 1;
  const earned = Math.max(early, Math.min(spent, latest));
  const speed = earned / Math.max(1, spent);
  const left = Math.ceil((total - earned) / speed - 1e-6);
  if (left > MAX_DAYS) return { why: "これまでの調子では完了が10年近く先になるので、予測の線を出していません" };

  const cost = last.ac / last.ev;
  const points: Point[] = [last];
  let end = last.day;
  for (let d = addDays(last.day, 1), n = 0; n < left || d <= planEnd; d = addDays(d, 1)) {
    if (!counts(d)) continue;
    if (!isOff(d) && n < left) {
      n++;
      if (n === left) end = d;
    }
    const ev = n >= left ? bac : Math.max(last.ev, valueAt(earned + n * speed));
    points.push({ day: d, pv: d >= planEnd ? bac : planAt(d), ev, ac: last.ac + (ev - last.ev) * cost });
  }
  return { points, end, planEnd, bac, eac: bac * cost, late: daysLeft(end, planEnd) };
}
