import { useEffect, useState } from "preact/hooks";

/** 押したボタンをしばらく ✓ にするための印。どのボタンかを key で覚え、少したつと元に戻る */
export function useDone(ms = 1200): [string | null, (key: string) => void] {
  const [done, set] = useState<{ key: string } | null>(null);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => set(null), ms);
    return () => clearTimeout(t);
  }, [done]);
  return [done?.key ?? null, (key) => set({ key })];
}
