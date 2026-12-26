import { isImeKey } from "./ime";

/** 押した所のそばに出す、小さなメニュー（エディタの中など、Preact の外で使う）。外を押すか Esc で閉じる */
export function popMenu(near: DOMRect, label: string, items: { label: string; run: () => void }[]) {
  const el = document.createElement("div");
  el.className = "menu ctx-menu";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", label);
  const close = () => {
    el.remove();
    removeEventListener("pointerdown", outside, true);
    removeEventListener("keydown", key, true);
    removeEventListener("scroll", close, true);
    removeEventListener("popstate", close);
  };
  const outside = (e: Event) => !(e.target instanceof Node && el.contains(e.target)) && close();
  const key = (e: KeyboardEvent) => {
    if (isImeKey(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const all = [...el.querySelectorAll("button")];
      const at = all.findIndex((b) => b === document.activeElement);
      all[(at + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
    } else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  for (const it of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = it.label;
    b.setAttribute("role", "menuitem");
    b.onmousedown = (e) => e.preventDefault(); // 本文の選択を保つ
    b.onclick = () => {
      close();
      it.run();
    };
    el.append(b);
  }
  document.body.append(el);
  const { width, height } = el.getBoundingClientRect();
  const below = near.bottom + 6;
  el.style.left = `${Math.max(8, Math.min(near.left, innerWidth - width - 8))}px`;
  el.style.top = `${below + height > innerHeight - 8 ? Math.max(8, near.top - height - 6) : below}px`;
  addEventListener("pointerdown", outside, true);
  addEventListener("keydown", key, true);
  addEventListener("scroll", close, true);
  addEventListener("popstate", close);
}
