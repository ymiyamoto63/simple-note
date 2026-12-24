/**
 * 明るい・暗い配色の切り替え。この端末にだけ覚える。
 * 既定は明るい配色（OS の設定には合わせない）。色は styles.css の変数、最初の適用は index.html（描画前に当ててちらつかせない）。
 */
export type Theme = "light" | "dark";

/** index.html の先頭のスクリプトも同じキーを読む */
const KEY = "theme";
const listeners = new Set<() => void>();

export const getTheme = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function onThemeChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function apply(theme: Theme) {
  if (theme === getTheme()) return;
  document.documentElement.dataset.theme = theme;
  document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.setAttribute("content", theme);
  for (const fn of [...listeners]) fn();
}

export function setTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // 覚えられなくても、開いている間は切り替わる
  }
  apply(theme);
}

/** 覚えている配色は変えずに、一時的に明るくする（印刷用）。戻す関数を返す */
export function lightForNow() {
  const before = getTheme();
  apply("light");
  return () => apply(before);
}

/** 同じブラウザの別のタブで切り替えたら、こちらも合わせる */
export function followOtherTabs() {
  addEventListener("storage", (e) => {
    if (e.key === KEY) apply(e.newValue === "dark" ? "dark" : "light");
  });
}
