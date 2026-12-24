import { canMove } from "../../kit/feel";

/**
 * 左メニューのドラッグの手触り。つかんだものが浮いて付いてきて、移し先に吸い付く。
 * 移す処理はブラウザ標準のドラッグのままで、ここは標準の半透明の絵の代わりを描くだけ。
 */
// 標準の絵を消すための透明な画像。つかんだ瞬間に読み込み済みでないと効かないので先に作る
const blank = typeof Image === "function" ? new Image() : null;
if (blank) blank.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const TARGET = ".ws-node.is-drop > .ws-row, .side-head.is-drop";
let current: { land: () => void } | null = null;

/** dragstart の中で呼ぶ。row はつかんだ行、label は浮かせる札の文字 */
export function lift(e: DragEvent, row: HTMLElement | null, label: string) {
  if (!row || !blank || !e.dataTransfer || !canMove()) return;
  e.dataTransfer.setDragImage(blank, 0, 0);
  const from = row.getBoundingClientRect();
  const card = document.createElement("div");
  card.className = "lift";
  card.setAttribute("aria-hidden", "true");
  card.textContent = label;
  document.body.append(card);
  const dim = row.animate([{ opacity: 0.35 }, { opacity: 0.35 }], { duration: 1, fill: "forwards" });

  const at = { x: from.left, y: from.top, scale: 1, turn: 0 };
  const pointer = { x: e.clientX, y: e.clientY };
  let frame = 0;
  let last = 0;
  const style = () => `translate(${at.x}px, ${at.y}px) rotate(${at.turn}deg) scale(${at.scale})`;
  const step = (now: number) => {
    const k = 1 - Math.exp(-(last ? Math.min(now - last, 50) : 16) / 45);
    last = now;
    const to = { x: pointer.x + 14, y: pointer.y - 10, scale: 1.04, turn: 3 };
    const target = document.querySelector(TARGET)?.getBoundingClientRect();
    if (target) {
      // 移し先の名前を隠さないよう、行の右端に吸い付ける
      to.x = Math.max(to.x, target.right - 36);
      to.y = target.top + (target.height - card.offsetHeight) / 2;
      to.scale = 0.88;
      to.turn = 0;
    }
    for (const p of ["x", "y", "scale", "turn"] as const) at[p] += (to[p] - at[p]) * k;
    card.style.transform = style();
    frame = requestAnimationFrame(step);
  };
  const over = (ev: DragEvent) => {
    pointer.x = ev.clientX;
    pointer.y = ev.clientY;
    card.style.opacity = "";
  };
  const leave = (ev: DragEvent) => {
    if (!ev.relatedTarget) card.style.opacity = "0"; // 窓の外へ出た
  };
  const finish = (to: { x: number; y: number }, scale: number) => {
    if (current !== me) return;
    current = null;
    cancelAnimationFrame(frame);
    document.removeEventListener("dragenter", over, true);
    document.removeEventListener("dragover", over, true);
    document.removeEventListener("dragleave", leave, true);
    document.removeEventListener("dragend", back, true);
    document.removeEventListener("mousemove", back, true);
    dim.cancel();
    const end = () => card.remove();
    card.animate([{ transform: style() }, { transform: `translate(${to.x}px, ${to.y}px) scale(${scale})`, opacity: 0 }], { duration: 200, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" }).finished.then(end, end);
  };
  const back = () => finish({ x: from.left, y: from.top }, 1);
  const me = {
    land: () => {
      const target = document.querySelector(TARGET)?.getBoundingClientRect();
      if (target) finish({ x: target.left + 20, y: target.top }, 0.2);
      else back();
    },
  };
  current?.land();
  current = me;
  document.addEventListener("dragenter", over, true);
  document.addEventListener("dragover", over, true);
  document.addEventListener("dragleave", leave, true);
  document.addEventListener("dragend", back, true);
  // つかんだ行がドラッグ中に消えると dragend が届かない。マウスが普通に動いたら終わったとみなす
  document.addEventListener("mousemove", back, true);
  frame = requestAnimationFrame(step);
}

/** 移すことが決まった時に、移す直前で呼ぶ。呼ばずに終わると、札は元の場所へ戻る */
export const land = () => current?.land();
