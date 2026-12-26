import { fontReady } from "../../../kit/font";
import type { Theme } from "../../../kit/theme";

/** Mermaid の図を描く。本文・差し込み・発表表示で共通 */

let mermaidP: Promise<typeof import("mermaid").default> | null = null;
/** 図の色。Mermaid は CSS の変数を読めないので、styles.css の色に合わせて値で書く。ここに無い色は、Mermaid がこの色から作る */
const COLORS: Record<Theme, Record<string, string | boolean>> = {
  light: { darkMode: false, fontSize: "14px", background: "#ffffff", textColor: "#22252b", primaryColor: "#fff4e3", primaryBorderColor: "#d98d2b", primaryTextColor: "#22252b", secondaryColor: "#f5f6f8", secondaryBorderColor: "#c5c9d0", tertiaryColor: "#fafafb", tertiaryBorderColor: "#d6d9de", lineColor: "#737782", edgeLabelBackground: "#ffffff", noteBkgColor: "#f5f6f8", noteBorderColor: "#c5c9d0", noteTextColor: "#22252b", rowOdd: "#ffffff", rowEven: "#fafafb", sectionBkgColor: "#fafafb", sectionBkgColor2: "#fafafb", altSectionBkgColor: "#ffffff", gridColor: "#d6d9de", taskBkgColor: "#fff4e3", taskBorderColor: "#d98d2b", taskTextColor: "#22252b", taskTextDarkColor: "#22252b", taskTextOutsideColor: "#22252b", activeTaskBkgColor: "#fff4e3", activeTaskBorderColor: "#d98d2b", doneTaskBkgColor: "#e6e8eb", doneTaskBorderColor: "#c5c9d0", critBkgColor: "#fdeceb", critBorderColor: "#d9534f", todayLineColor: "#d9534f", pieStrokeColor: "#ffffff", pieOuterStrokeColor: "#d6d9de", pieOpacity: "1", pieSectionTextColor: "#22252b", pie1: "#f3c98b", pie2: "#a9c6ea", pie3: "#a8d9bb", pie4: "#f0b3ae", pie5: "#d3bfe8", pie6: "#cfd3d9", pie7: "#ead9a0", pie8: "#9fd3d6" },
  dark: { darkMode: true, fontSize: "14px", background: "#191a1d", textColor: "#e4e5e8", primaryColor: "#3a2d1b", primaryBorderColor: "#e59d3f", primaryTextColor: "#e4e5e8", secondaryColor: "#2a2c31", secondaryBorderColor: "#555a63", tertiaryColor: "#212327", tertiaryBorderColor: "#44484f", lineColor: "#9a9ea8", edgeLabelBackground: "#191a1d", noteBkgColor: "#2a2c31", noteBorderColor: "#555a63", noteTextColor: "#e4e5e8", rowOdd: "#191a1d", rowEven: "#212327", sectionBkgColor: "#212327", sectionBkgColor2: "#212327", altSectionBkgColor: "#191a1d", gridColor: "#44484f", taskBkgColor: "#3a2d1b", taskBorderColor: "#e59d3f", taskTextColor: "#e4e5e8", taskTextDarkColor: "#e4e5e8", taskTextOutsideColor: "#e4e5e8", activeTaskBkgColor: "#3a2d1b", activeTaskBorderColor: "#e59d3f", doneTaskBkgColor: "#34373d", doneTaskBorderColor: "#555a63", critBkgColor: "#4a2a29", critBorderColor: "#ec7470", todayLineColor: "#ec7470", pieStrokeColor: "#191a1d", pieOuterStrokeColor: "#44484f", pieOpacity: "1", pieSectionTextColor: "#e4e5e8", pie1: "#8a5a1e", pie2: "#2f5582", pie3: "#2c6b46", pie4: "#8a3f3c", pie5: "#5f4680", pie6: "#4a4e57", pie7: "#766223", pie8: "#2b676b" },
};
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

export const svgKey = (theme: Theme, code: string) => `${theme}\n${code}`;
/** 配色の指定は Mermaid 全体の設定なので、1枚ずつ順に描いて混ざらないようにする */
let drawing: Promise<unknown> = Promise.resolve();
export function drawMermaid(theme: Theme, code: string): Promise<string> {
  const run = drawing.then(async () => {
    const cached = svgCache.get(svgKey(theme, code));
    if (cached) return cached;
    // 枠の大きさは文字の幅から決まるので、フォントが替わる前に測らせない
    const [m] = await Promise.all([loadMermaid(), fontReady(code)]);
    m.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", themeVariables: COLORS[theme], fontFamily: "inherit" });
    const { svg } = await m.render(`mmd-${++mermaidSeq}`, code);
    svgCache.set(svgKey(theme, code), svg);
    return svg;
  });
  drawing = run.catch(() => {});
  return run;
}
