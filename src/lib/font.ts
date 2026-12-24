/**
 * 画面の文字（LINE Seed JP）。社内サーバーから配るので、利用者は何も入れなくてよい。
 * 全部で約4MBあるが、約120個に分かれていて、画面に出た字を含む分だけブラウザが取りに行く（控えは sw.js）。
 * 起動を待たせないよう後から読み、届くまでと、入っていない字（﨑 など）は端末のフォントで出す。
 */
const NAME = '"LINE Seed JP"';
let sheet: Promise<unknown> = Promise.resolve();

export function loadFont() {
  // デモは1ファイルに収めるため、端末のフォントのまま
  if (import.meta.env.VITE_DEMO === "1") return;
  // 読めなくても端末のフォントで使えるので、何もしない
  sheet = Promise.all([import("@fontsource/line-seed-jp/400.css"), import("@fontsource/line-seed-jp/700.css")]).catch(() => {});
}

/** 文字の幅を測って描く物（図）のために、使う字が届くのを待つ。届かなくても1秒で進む */
export async function fontReady(text: string) {
  if (typeof document === "undefined" || !document.fonts) return;
  const load = sheet.then(() => Promise.all([document.fonts.load(`400 16px ${NAME}`, text), document.fonts.load(`700 16px ${NAME}`, text)])).catch(() => {});
  await Promise.race([load, new Promise((r) => setTimeout(r, 1000))]);
}

/** 後から届いた字に切り替わるたびに知らせる。戻り値を呼ぶとやめる */
export function onFontSwap(fn: () => void) {
  document.fonts?.addEventListener("loadingdone", fn);
  return () => document.fonts?.removeEventListener("loadingdone", fn);
}
