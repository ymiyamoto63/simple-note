import { useLayoutEffect } from "preact/hooks";
import { isImeKey } from "../lib/ime";

/** 開いているメニューや小窓を、Esc と外側のクリックで閉じる。keep は「内側」とみなす要素（開くボタンも含める）のセレクタ */
export function useDismiss(open: boolean, close: () => void, keep: string) {
  // 描いた直後の Esc も受けられるよう、表示と同時に付ける
  useLayoutEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !(e.target as Element | null)?.closest?.(keep) && close();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || isImeKey(e)) return;
      // エディタなど、下にある物の Esc までは働かせない
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    addEventListener("pointerdown", down, true);
    addEventListener("keydown", key, true);
    return () => {
      removeEventListener("pointerdown", down, true);
      removeEventListener("keydown", key, true);
    };
  });
}
