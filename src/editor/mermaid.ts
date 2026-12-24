import { fontReady } from "../lib/font";
import type { Theme } from "../lib/theme";

/** Mermaid の図を描く。本文・差し込み・発表表示で共通 */

let mermaidP: Promise<typeof import("mermaid").default> | null = null;
/** 描いた図（配色ごと） */
export const svgCache = new Map<string, string>();
let mermaidSeq = 0;
function loadMermaid() {
  if (!mermaidP) {
    // 初回だけ遅延読み込み（本体は大きいので、使うページでしか読まない）
    const load: Promise<typeof import("mermaid").default> =
      import.meta.env.VITE_DEMO === "1"
        ? // デモ版は1ファイルに収めるため、Mermaid だけ CDN から読む
          new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js";
            s.onload = () => resolve((window as unknown as { mermaid: typeof import("mermaid").default }).mermaid);
            s.onerror = reject;
            document.head.appendChild(s);
          })
        : import("mermaid").then((m) => m.default);
    mermaidP = load;
    load.catch(() => (mermaidP = null)); // つながらなかっただけなら、次に描く時にもう一度読む
  }
  return mermaidP;
}

/** 図は本文の文字から組み立てた HTML なので、画面に入れる前に、動くもの（スクリプトや onclick など）を必ず落とす */
async function cleanSvg(svg: string) {
  const { default: DOMPurify } = await import("dompurify");
  return DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ["foreignobject"], ADD_ATTR: ["dominant-baseline", "target"], HTML_INTEGRATION_POINTS: { foreignobject: true } });
}

export const svgKey = (theme: Theme, code: string) => `${theme}\n${code}`;
/** 配色の指定は Mermaid 全体の設定なので、1枚ずつ順に描いて混ざらないようにする */
let drawing: Promise<unknown> = Promise.resolve();
export function drawMermaid(theme: Theme, code: string): Promise<string> {
  const run = drawing.then(async () => {
    const cached = svgCache.get(svgKey(theme, code));
    if (cached) return cached;
    // 枠の大きさは文字の幅から決まるので、フォントが替わる前に測らせない
    const [m] = await Promise.all([loadMermaid(), fontReady(code)]);
    m.initialize({ startOnLoad: false, securityLevel: "strict", theme: theme === "dark" ? "dark" : "default", fontFamily: "inherit" });
    const svg = await cleanSvg((await m.render(`mmd-${++mermaidSeq}`, code)).svg);
    svgCache.set(svgKey(theme, code), svg);
    return svg;
  });
  drawing = run.catch(() => {});
  return run;
}
