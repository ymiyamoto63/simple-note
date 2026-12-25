import type { Point } from "../domain/record";
import { amount } from "./evmView";

/** 推移の記録を、PV・EV・AC の折れ線で描く。横は日付の間隔どおりに置く */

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

export function drawTrend(points: Point[], money: boolean, unit: string): HTMLElement {
  const root = document.createElement("div");
  root.className = "cm-trend";
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last || points.length < 2) {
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
  caption.append(`単位：${money ? "万円" : unit || "工数"}`);
  const plot = document.createElement("div");
  plot.className = "cm-trend-plot";
  const tip = document.createElement("div");
  tip.className = "cm-trend-tip";
  tip.hidden = true;
  root.append(caption, plot);

  const { top, step } = scaleOf(Math.max(...points.flatMap((p) => [p.pv, p.ev, p.ac])));
  const draw = (width: number) => {
    const [w, h] = [Math.max(120, width - PAD.left - PAD.right), HEIGHT - PAD.top - PAD.bottom];
    const x = (d: Date) => PAD.left + ((+d - +first.day) / Math.max(1, +last.day - +first.day)) * w;
    const y = (v: number) => PAD.top + h - (v / top) * h;
    const el = svg("svg", { width, height: HEIGHT, role: "img", "aria-label": `推移。${md(last.day)} の時点で ${SERIES.map((s) => `${s.name} ${amount(last[s.key], money)}`).join("、")}` });
    for (let v = 0; v <= top + step / 2; v += step) {
      el.append(svg("line", { x1: PAD.left, x2: PAD.left + w, y1: y(v), y2: y(v), class: "cm-trend-grid" }), svg("text", { x: PAD.left - 8, y: y(v) + 4, "text-anchor": "end" }, amount(v, money)));
    }
    let used = -Infinity;
    points.forEach((p, i) => {
      // 右端の日付は必ず出し、近すぎる物は省く
      if (i < points.length - 1 && (x(p.day) - used < 44 || x(last.day) - x(p.day) < 44)) return;
      used = x(p.day);
      el.append(svg("text", { x: used, y: HEIGHT - 8, "text-anchor": "middle" }, md(p.day)));
    });
    const guide = svg("line", { y1: PAD.top, y2: PAD.top + h, class: "cm-trend-guide", visibility: "hidden" });
    el.append(guide);
    const names = spread(SERIES.map((s) => y(last[s.key])), 15, PAD.top + h);
    SERIES.forEach((s, i) => {
      el.append(svg("polyline", { points: points.map((p) => `${x(p.day)},${y(p[s.key])}`).join(" "), class: `cm-trend-line is-${s.key}` }));
      for (const p of points) el.append(svg("circle", { cx: x(p.day), cy: y(p[s.key]), r: 4, class: `cm-trend-dot is-${s.key}` }));
      el.append(svg("text", { x: x(last.day) + 10, y: (names[i] ?? 0) + 4, class: "cm-trend-name" }, `${s.name} ${amount(last[s.key], money)}`));
    });
    plot.replaceChildren(el, tip);
    plot.onpointermove = (e) => {
      const at = e.clientX - plot.getBoundingClientRect().left;
      const p = points.reduce((a, b) => (Math.abs(x(b.day) - at) < Math.abs(x(a.day) - at) ? b : a));
      guide.setAttribute("x1", String(x(p.day)));
      guide.setAttribute("x2", String(x(p.day)));
      guide.setAttribute("visibility", "visible");
      tip.textContent = `${md(p.day)}　${SERIES.map((s) => `${s.name} ${amount(p[s.key], money)}`).join("　")}`;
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
