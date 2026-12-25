/**
 * 操作の手応え（短い動き）。見た目だけで、本文にも保存にも触れない。
 * 要素の animate() だけで動かすので、終われば何も残らず、入力や画面の切り替えも待たせない。
 * OS で「視差効果を減らす」にしている人には出さない。
 */
const canMove = () => typeof Element.prototype.animate === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** ピンが上から落ちて刺さる */
export function stick(el: Element | null | undefined) {
  if (!el || !canMove()) return;
  el.animate(
    [
      { transform: "translateY(-9px) rotate(14deg)", easing: "ease-in" },
      { transform: "translateY(2px) scale(1.12, .84)", offset: 0.55 },
      { transform: "none" },
    ],
    { duration: 260 },
  );
}

/** 完了にした文字へ、左から取り消し線を引く。el は文字の並び（inline）の要素。折り返しも上の行から順に引ける */
export function strike(el: Element | null | undefined) {
  if (!el || !canMove()) return;
  const line = {
    textDecorationColor: "transparent",
    backgroundImage: "linear-gradient(currentColor, currentColor)",
    backgroundRepeat: "no-repeat",
    backgroundPosition: "0 55%",
  };
  el.animate(
    [
      { ...line, backgroundSize: "0 1px" },
      { ...line, backgroundSize: "100% 1px" },
    ],
    { duration: 240, easing: "ease-out" },
  );
}

/** はじける粒の数と、飛ぶ長さ（px） */
const DOTS = 10;
const REACH = 27;
/** リストを全部終えた時に、粒がはじける。at はチェックボックスの位置 */
export function cheer(at: DOMRect) {
  if (!canMove()) return;
  const box = document.createElement("div");
  box.className = "burst";
  box.setAttribute("aria-hidden", "true");
  box.style.left = `${at.left + at.width / 2}px`;
  box.style.top = `${at.top + at.height / 2}px`;
  document.body.append(box);
  const runs = Array.from({ length: DOTS }, (_, i) => {
    const dot = document.createElement("i");
    box.append(dot);
    const angle = (i / DOTS) * Math.PI * 2;
    const r = i % 2 ? REACH * 0.67 : REACH;
    const to = `translate(${Math.cos(angle) * r}px, ${Math.sin(angle) * r}px)`;
    return dot.animate(
      [
        { transform: "scale(1)", opacity: 1, easing: EASE },
        { transform: `${to} scale(1)`, opacity: 1, offset: 0.6, easing: "ease-in" },
        { transform: `${to} scale(0)`, opacity: 0 },
      ],
      { duration: 300, fill: "forwards" },
    ).finished;
  });
  void Promise.allSettled(runs).then(() => box.remove());
}

/** 左メニューのページの行を縮めて消す。消す処理の直前に呼ぶ（本物はすぐ消え、写しだけが縮む） */
export function shrinkPageRow(pageId: string) {
  if (!canMove()) return;
  const row = [...document.querySelectorAll<HTMLElement>(".ws-page-row")].find((el) => el.dataset.page === pageId);
  if (!row) return;
  const ghost = row.cloneNode(true) as HTMLElement;
  delete ghost.dataset.page;
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.overflow = "hidden";
  row.before(ghost);
  const end = () => ghost.remove();
  ghost
    .animate([{ height: `${row.offsetHeight}px`, opacity: 1 }, { height: "0px", opacity: 0, transform: "translateX(-10px)" }], { duration: 200, easing: EASE })
    .finished.then(end, end);
}

/** 移した先のワークスペースを光らせる（null は未分類）。閉じた中にある時は、見えている一番近い親を光らせる */
export function flashWorkspace(folder: string | null) {
  if (!canMove()) return;
  // 移した先が初めてのワークスペースなら、行ができるのは次の描画のあと
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const rows = new Map([...document.querySelectorAll<HTMLElement>(".ws-row[data-ws]")].map((el) => [el.dataset.ws ?? "", el]));
      let path = folder ?? "";
      while (path && !rows.has(path)) path = path.slice(0, Math.max(0, path.lastIndexOf("/")));
      if (folder && !path) return;
      const row = rows.get(path);
      const glow = { backgroundColor: "color-mix(in srgb, var(--accent) 38%, transparent)" };
      row?.animate([glow, { ...glow, offset: 0.35 }, { backgroundColor: "transparent" }], { duration: 600, easing: "ease-out" });
    }),
  );
}
