import type { Forecast } from "../domain/forecast";
import type { Point } from "../domain/record";
import { amount } from "./evmView";

/** 推移の記録を、PV・EV・AC の折れ線で描く。横は日付の間隔どおりに置く。最後の記録から先には、予測を点線で足す */

const SERIES = [
  { key: "pv", name: "PV", note: "計画" },
  { key: "ev", name: "EV", note: "終わった分" },
  { key: "ac", name: "AC", note: "かかった分" },
] as const;
const HEIGHT = 230;
const PAD = { top: 14, right: 92, bottom: 26, left: 52 };
const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;

const svg = (name: string, attrs: Record<string, string | number>, text = "") => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text) e.textContent = text;
  return e;
};

/** 0 から max までの、切りのよい目盛り */
function scaleOf(max: number): { top: number; step: number } {
  const raw = Math.max(max, 1e-9) / 4;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((n) => n * unit >= raw) ?? 10) * unit;
  return { top: Math.ceil(max / step - 1e-9) * step || step, step };
}

/** 線の右端に付ける名前が重ならないよう、上から順に押し下げる */
function spread(ys: number[], gap: number, bottom: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  order.forEach((o, n) => (o.y = Math.max(o.y, (order[n - 1]?.y ?? -Infinity) + gap)));
  const over = (order.at(-1)?.y ?? 0) - bottom;
  if (over > 0) for (const o of order) o.y -= over;
  return order.sort((a, b) => a.i - b.i).map((o) => o.y);
}

const noteOf = (text: string) => {
  const p = document.createElement("p");
  p.className = "cm-trend-note";
  p.textContent = text;
  return p;
};
/** 「このまま進むと…」の1行 */
function summaryOf(f: Forecast, from: Date, money: boolean, unit: string) {
  const day = (d: Date) => (d.getFullYear() === from.getFullYear() ? md(d) : `${d.getFullYear()}/${md(d)}`);
  const text = (n: number) => `${amount(n, money)}${money ? "万円" : unit}`;
  const gap = f.late > 0 ? `${f.late}日遅れ` : f.late < 0 ? `${-f.late}日早い` : "同じ日";
  const p = noteOf("これまでの調子が続くと、完了は ");
  const strong = (s: string) => Object.assign(document.createElement("b"), { textContent: s });
  p.append(strong(day(f.end)), `（計画の ${day(f.planEnd)} ${f.late ? "より" : "と"}${gap}）、AC は `, strong(text(f.eac)), `（計画は ${text(f.bac)}）の見込みです`);
  p.title = "点線は予測です。進みは、終わった分が計画の何営業日目に当たるかから今までの速さを出し、残りの計画をその速さでたどります。工数は、残りも今までの CPI でかかるとしています";
  return p;
}

export function drawTrend(points: Point[], money: boolean, unit: string, next: Forecast | { why: string } | null = null): HTMLElement {
  const ahead = next && "points" in next ? next : null;
  const root = document.createElement("div");
  root.className = "cm-trend";
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last || (points.length < 2 && !ahead)) {
    root.classList.add("is-empty");
    root.textContent = points.length ? "記録が2回分になると、ここに推移のグラフが出ます" : money ? "金額の記録がまだありません" : "基準日・PV・EV・AC のそろった行がありません";
    return root;
  }
  const caption = document.createElement("div");
  caption.className = "cm-trend-key";
  for (const s of SERIES) {
    const item = document.createElement("span");
    item.className = `is-${s.key}`;
    item.append(document.createElement("i"), `${s.name}（${s.note}）`);
    caption.append(item);
  }
  if (ahead) {
    const item = document.createElement("span");
    item.className = "is-ahead";
    item.append(document.createElement("i"), "予測");
    caption.append(item);
  }
  caption.append(`単位：${money ? "万円" : unit || "工数"}`);
  const plot = document.createElement("div");
  plot.className = "cm-trend-plot";
  const tip = document.createElement("div");
  tip.className = "cm-trend-tip";
  tip.hidden = true;
  root.append(caption, plot);
  if (ahead) root.append(summaryOf(ahead, last.day, money, unit));
  else if (next && "why" in next) root.append(noteOf(next.why));

  const future = ahead?.points.slice(1) ?? [];
  const shown = [...points, ...future];
  const finish = shown.at(-1)?.day ?? last.day;
  const { top, step } = scaleOf(shown.reduce((n, p) => Math.max(n, p.pv, p.ev, p.ac), 0));
  const draw = (width: number) => {
    const [w, h] = [Math.max(120, width - PAD.left - PAD.right), HEIGHT - PAD.top - PAD.bottom];
    const x = (d: Date) => PAD.left + ((+d - +first.day) / Math.max(1, +finish - +first.day)) * w;
    const y = (v: number) => PAD.top + h - (v / top) * h;
    const el = svg("svg", { width, height: HEIGHT, role: "img", "aria-label": `推移。${md(last.day)} の時点で ${SERIES.map((s) => `${s.name} ${amount(last[s.key], money)}`).join("、")}${ahead ? `。完了の見込みは ${md(ahead.end)}` : ""}` });
    if (ahead) el.append(svg("rect", { x: x(last.day), y: PAD.top, width: PAD.left + w - x(last.day), height: h, class: "cm-trend-ahead-area" }));
    for (let v = 0; v <= top + step / 2; v += step) {
      el.append(svg("line", { x1: PAD.left, x2: PAD.left + w, y1: y(v), y2: y(v), class: "cm-trend-grid" }), svg("text", { x: PAD.left - 8, y: y(v) + 4, "text-anchor": "end" }, amount(v, money)));
    }
    // 完了の見込み、計画の終わり、最後の記録の順に場所を取り、近すぎる物は省く
    const used: number[] = [];
    for (const d of [...(ahead ? [ahead.end, ahead.planEnd] : []), last.day, ...points.map((p) => p.day)]) {
      if (used.some((u) => Math.abs(u - x(d)) < 44)) continue;
      used.push(x(d));
      el.append(svg("text", { x: x(d), y: HEIGHT - 8, "text-anchor": "middle", class: +d === +(ahead?.end ?? 0) ? "cm-trend-name" : "" }, md(d)));
    }
    const guide = svg("line", { y1: PAD.top, y2: PAD.top + h, class: "cm-trend-guide", visibility: "hidden" });
    el.append(guide);
    const right = shown.at(-1) ?? last;
    const names = spread(SERIES.map((s) => y(right[s.key])), 15, PAD.top + h);
    if (ahead) {
      el.append(svg("line", { x1: x(last.day), x2: x(last.day), y1: PAD.top, y2: PAD.top + h, class: "cm-trend-guide" }));
      for (const s of SERIES) {
        // 計画は計画の終わりまで、終わった分とかかった分は完了の見込みまで
        const until = s.key === "pv" ? ahead.planEnd : ahead.end;
        const all = [last, ...future.filter((p) => p.day <= until)];
        // 休みの日ごとの細かい段が出ないよう、線は1週間おきの点で引く
        const line = all.filter((_, i) => i % 5 === 0 || i === all.length - 1);
        el.append(svg("polyline", { points: line.map((p) => `${x(p.day)},${y(p[s.key])}`).join(" "), class: `cm-trend-line is-${s.key}${s.key === "pv" ? "" : " is-ahead"}` }));
        const end = line.at(-1);
        if (end && s.key !== "pv") el.append(svg("circle", { cx: x(end.day), cy: y(end[s.key]), r: 4, class: `cm-trend-goal is-${s.key}` }));
      }
    }
    SERIES.forEach((s, i) => {
      el.append(svg("polyline", { points: points.map((p) => `${x(p.day)},${y(p[s.key])}`).join(" "), class: `cm-trend-line is-${s.key}` }));
      for (const p of points) el.append(svg("circle", { cx: x(p.day), cy: y(p[s.key]), r: 4, class: `cm-trend-dot is-${s.key}` }));
      el.append(svg("text", { x: x(finish) + 10, y: (names[i] ?? 0) + 4, class: "cm-trend-name" }, `${s.name} ${amount(right[s.key], money)}`));
    });
    plot.replaceChildren(el, tip);
    plot.onpointermove = (e) => {
      const at = e.clientX - plot.getBoundingClientRect().left;
      const p = shown.reduce((a, b) => (Math.abs(x(b.day) - at) < Math.abs(x(a.day) - at) ? b : a));
      guide.setAttribute("x1", String(x(p.day)));
      guide.setAttribute("x2", String(x(p.day)));
      guide.setAttribute("visibility", "visible");
      tip.textContent = `${md(p.day)}${p.day > last.day ? " の予測" : ""}　${SERIES.map((s) => `${s.name} ${amount(p[s.key], money)}`).join("　")}`;
      tip.hidden = false;
      tip.style.left = `${Math.max(0, Math.min(x(p.day) - tip.offsetWidth / 2, width - tip.offsetWidth))}px`;
    };
    plot.onpointerleave = () => {
      tip.hidden = true;
      guide.setAttribute("visibility", "hidden");
    };
  };
  draw(700);
  // 幅は置かれてから決まる。窓の幅が変わった時も描き直す
  new ResizeObserver(([e]) => e && e.contentRect.width > 0 && draw(Math.floor(e.contentRect.width))).observe(plot);
  return root;
}
