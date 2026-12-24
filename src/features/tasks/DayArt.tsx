import type { ComponentChildren } from "preact";

/**
 * その日の一枚絵。日付だけから描くので、同じ日は誰が見ても同じ絵、次の日は必ず違う絵になる。
 * 画像は持たず、SVG をその場で組み立てる。
 */
const W = 640;
const H = 300;

type Sky = { top: string; low: string; orb: string; hills: [string, string, string]; ink: string; night?: boolean };
const SKIES: [Sky, ...Sky[]] = [
  { top: "#f7c9a9", low: "#fdeedd", orb: "#fff6e6", hills: ["#e9ab8c", "#c97f6b", "#8f5a5c"], ink: "#5e3d47" }, // 朝焼け
  { top: "#9fd0e6", low: "#eef8f6", orb: "#fffbe6", hills: ["#a9d3bd", "#74b096", "#4a8573"], ink: "#2f5a55" }, // 昼
  { top: "#e8865a", low: "#fbd58c", orb: "#fff0c2", hills: ["#c9695a", "#8f4a5c", "#54344f"], ink: "#3a2540" }, // 夕焼け
  { top: "#1f2b52", low: "#5a6a9c", orb: "#f8f0d0", hills: ["#44548a", "#2f3c6b", "#1c264a"], ink: "#111a36", night: true }, // 夜
  { top: "#c9bfe0", low: "#f6ecf1", orb: "#ffffff", hills: ["#b3a5cf", "#8a7cb0", "#5c5385"], ink: "#423c66" }, // 薄明
];

/** 種から決まる 0〜1 の乱数（mulberry32） */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Draw = { sky: Sky; r: () => number; ground: (x: number) => number; front: string };
const span = (n: number) => Array.from({ length: n }, (_, i) => i);

type Scene = (d: Draw) => ComponentChildren;
const SCENES: [Scene, ...Scene[]] = [
  // 森
  ({ sky, r, ground }) =>
    span(26).map((i) => {
      const x = r() * W;
      const h = 26 + r() * 34;
      const y = ground(x) + 6;
      return <path key={i} d={`M${x} ${y - h}l${h * 0.26} ${h}h${-h * 0.52}z`} fill={sky.ink} opacity={0.75 + r() * 0.25} />;
    }),
  // 湖とヨット
  ({ sky, r }) => {
    const x = 150 + r() * 340;
    return (
      <>
        <rect y="222" width={W} height="78" fill={sky.low} />
        <rect y="222" width={W} height="78" fill={sky.hills[1]} opacity=".45" />
        {span(14).map((i) => {
          const w = 20 + r() * 70;
          return <rect key={i} x={r() * W} y={230 + r() * 62} width={w} height="2" rx="1" fill={sky.orb} opacity=".55" />;
        })}
        <path d={`M${x} 176v56h34z`} fill={sky.orb} />
        <path d={`M${x - 5} 190v42h-22z`} fill={sky.orb} opacity=".8" />
        <path d={`M${x - 32} 236h72l-12 14h-48z`} fill={sky.ink} />
      </>
    );
  },
  // 気球
  ({ sky, r }) =>
    span(3).map((i) => {
      const x = 110 + i * 200 + r() * 70;
      const y = 60 + r() * 70;
      const s = 0.6 + r() * 0.6;
      const c = ["#e2725b", "#d98d2b", "#4f8fb8"][i];
      return (
        <g key={i} transform={`translate(${x} ${y}) scale(${s})`}>
          <path d="M-13 30L-6 50M13 30L6 50" stroke={sky.ink} stroke-width="1.5" />
          <path d="M0-34c22 0 34 15 34 32 0 16-14 26-21 34h-26c-7-8-21-18-21-34 0-17 12-32 34-32z" fill={c} />
          <path d="M0-34c9 0 13 15 13 32 0 16-5 26-7 34H-6c-2-8-7-18-7-34 0-17 4-32 13-32z" fill="#fff" opacity=".45" />
          <rect x="-7" y="49" width="14" height="10" rx="2" fill={sky.ink} />
        </g>
      );
    }),
  // 雪山
  ({ sky, r, front }) => {
    const x = 230 + r() * 180;
    const y = 62 + r() * 22;
    return (
      <>
        <path d={`M${x} ${y}L${x + 236} 300H${x - 236}z`} fill={sky.hills[1]} />
        <path d={`M${x} ${y}l58 57-20-6-14 17-20-15-20 16-16-15-26 5z`} fill="#fff" opacity=".92" />
        <path d={front} fill={sky.hills[2]} />
      </>
    );
  },
  // 灯りのともる家
  ({ sky, r, ground }) =>
    span(6).map((i) => {
      const x = 50 + i * 98 + r() * 34;
      const w = 34 + r() * 16;
      const h = 26 + r() * 16;
      const y = ground(x + w / 2) + 12;
      return (
        <g key={i}>
          <path d={`M${x} ${y}v${-h}h${w}v${h}z`} fill={sky.ink} />
          <path d={`M${x - 5} ${y - h}l${w / 2 + 5}-18 ${w / 2 + 5} 18z`} fill={sky.hills[0]} />
          <rect x={x + w / 2 - 5} y={y - h + 8} width="10" height="10" rx="1.5" fill="#ffd98a" />
        </g>
      );
    }),
  // 花畑
  ({ sky, r, ground }) =>
    span(46).map((i) => {
      const x = r() * W;
      const y = Math.min(H - 6, ground(x) + 8 + r() * 60);
      const s = 2.5 + ((y - 200) / 100) * 4;
      return (
        <g key={i}>
          <path d={`M${x} ${y}v${s * 3}`} stroke={sky.ink} stroke-width="1.2" opacity=".6" />
          <circle cx={x} cy={y} r={Math.max(2.5, s)} fill={["#fff", "#f6c453", "#ec8f8f"][i % 3]} />
        </g>
      );
    }),
];

/** その日の通し番号。景色と空の数は互いに素なので、同じ組み合わせは30日先まで出ない */
export function artOf(d: Date) {
  const day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  return { day, scene: day % SCENES.length, sky: day % SKIES.length };
}

export function DayArt({ date }: { date: Date }) {
  const art = artOf(date);
  const sky = SKIES[art.sky] ?? SKIES[0];
  const scene = SCENES[art.scene] ?? SCENES[0];
  const r = random(art.day);
  const orb = { x: 90 + r() * 460, y: 58 + r() * 50, r: 20 + r() * 12 };
  const wave = (base: number, size: number) => {
    const a = r() * 6;
    const b = r() * 6;
    return (x: number) => base + Math.sin(x / 95 + a) * size + Math.sin(x / 41 + b) * size * 0.35;
  };
  const hills = [wave(178, 22), wave(206, 17), wave(238, 12)] as const;
  const hill = (f: (x: number) => number) => `M0 ${H}` + span(33).map((i) => `L${i * 20} ${f(i * 20).toFixed(1)}`).join("") + `V${H}z`;
  return (
    <svg class="day-art" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="今日の一枚">
      <defs>
        <linearGradient id="day-sky" x2="0" y2="1">
          <stop stop-color={sky.top} />
          <stop offset=".8" stop-color={sky.low} />
        </linearGradient>
      </defs>
      <rect width={W} height={H} fill="url(#day-sky)" />
      {sky.night && span(40).map((i) => <circle key={i} cx={r() * W} cy={r() * 160} r={0.6 + r() * 1.2} fill="#fff" opacity={0.4 + r() * 0.6} />)}
      <circle cx={orb.x} cy={orb.y} r={orb.r * 1.8} fill={sky.orb} opacity=".25" />
      <circle cx={orb.x} cy={orb.y} r={orb.r} fill={sky.orb} />
      {!sky.night &&
        span(3).map((i) => {
          const x = r() * W;
          const y = 30 + r() * 70;
          return <path key={i} d={`M${x} ${y}h70a11 11 0 0 0-14-14 18 18 0 0 0-34-4 14 14 0 0 0-22 18z`} fill="#fff" opacity=".6" />;
        })}
      {hills.map((f, i) => <path key={i} d={hill(f)} fill={sky.hills[i]} />)}
      {scene({ sky, r, ground: hills[2], front: hill(hills[2]) })}
    </svg>
  );
}
