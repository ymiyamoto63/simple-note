import { useEffect, useRef } from "preact/hooks";

/** 上に重ねて開いた画面を Esc で閉じる。返す ref を閉じるボタンに付けると、開いた時にそこへフォーカスを移す */
export function useCloseKey(onClose: () => void) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  return button;
}
