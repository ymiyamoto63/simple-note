import { useEffect, useState } from "preact/hooks";
import { getTheme, onThemeChange } from "../lib/theme";

/** 今の配色（ライト・ダーク）。切り替わったら描き直す */
export function useTheme() {
  const [theme, set] = useState(getTheme);
  useEffect(() => onThemeChange(() => set(getTheme())), []);
  return theme;
}
