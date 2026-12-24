import { useEffect, useState } from "preact/hooks";

/** この画面（タブ）が表に出ているか */
export function useVisible() {
  const [visible, set] = useState(document.visibilityState === "visible");
  useEffect(() => {
    const l = () => set(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", l);
    return () => document.removeEventListener("visibilitychange", l);
  }, []);
  return visible;
}
