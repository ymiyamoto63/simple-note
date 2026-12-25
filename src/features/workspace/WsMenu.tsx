import { createPortal } from "preact/compat";
import { useLayoutEffect, useRef } from "preact/hooks";
import { useDismiss } from "../../kit/useDismiss";

export type WsMenuAt = { path: string; x: number; y: number; from: HTMLElement };

/** ワークスペースの行の「＋」「⋯」などのメニュー。左メニューの幅で切れないように、画面の一番外側に出す */
export function WsMenu({ at, items, onClose }: { at: WsMenuAt; items: { label: string; danger?: boolean; run: () => void }[]; onClose: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  useDismiss(
    true,
    () => {
      onClose();
      if (el.current?.contains(document.activeElement)) at.from.focus();
    },
    ".ws-menu, .ws-more-act",
  );
  useLayoutEffect(() => {
    const box = el.current;
    if (!box) return;
    const r = box.getBoundingClientRect();
    box.style.left = `${Math.max(8, Math.min(at.x, innerWidth - r.width - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(at.y, innerHeight - r.height - 8))}px`;
    box.querySelector("button")?.focus({ preventScroll: true });
    // 左メニューを動かすと、開いた行から離れてしまうので閉じる
    const onScroll = (e: Event) => !box.contains(e.target as Node) && onClose();
    addEventListener("scroll", onScroll, true);
    return () => removeEventListener("scroll", onScroll, true);
  }, [at]);
  return createPortal(
    <div
      class="menu ctx-menu ws-menu"
      role="menu"
      tabIndex={-1}
      ref={el}
      onKeyDown={(e) => {
        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const all = [...e.currentTarget.querySelectorAll("button")];
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
      }}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          class={it.danger ? "danger" : ""}
          onClick={() => {
            onClose();
            it.run();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
