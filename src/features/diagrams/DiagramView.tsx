import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "../../kit/icons";

const PAD = 24;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * 図（Mermaid の SVG）を画面いっぱいに出す。文字が読める大きさ（原寸以上）で開き、はみ出す分はスクロールかドラッグで動かす。
 * 画像として読み込むと文字の書体が変わるので、SVG のまま置く。
 */
export function DiagramView({ svg, onClose }: { svg: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const size = useMemo(() => {
    const [, , w = 0, h = 0] = /viewBox="([^"]+)"/.exec(svg)?.[1]?.trim().split(/[\s,]+/).map(Number) ?? [];
    return w > 0 && h > 0 ? { w, h } : { w: 800, h: 600 };
  }, [svg]);
  const fit = () => Math.min((innerWidth - PAD * 2) / size.w, (innerHeight - PAD * 2 - 48) / size.h);
  const [scale, setScale] = useState(() => clamp(fit(), 1, 2));
  /** 拡大・縮小の前に見ていた中心（図の中での割合）。大きさが変わっても同じ所を見せる */
  const center = useRef<{ x: number; y: number } | null>(null);

  const zoom = (next: (s: number) => number) => {
    const el = box.current;
    if (el) center.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight };
    setScale((s) => clamp(next(s), Math.min(fit(), 0.25), 5));
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !center.current) return;
    el.scrollLeft = center.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = center.current.y * el.scrollHeight - el.clientHeight / 2;
  }, [scale]);

  useEffect(() => {
    close.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.ctrlKey || e.metaKey || e.altKey) return;
      else if (e.key === "+" || e.key === ";") zoom((s) => s * 1.25);
      else if (e.key === "-") zoom((s) => s / 1.25);
      else if (e.key === "0") zoom(fit);
    };
    // Ctrl＋ホイール（トラックパッドのつまむ操作も同じ）は、画面全体ではなく図を拡大する
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom((s) => s * Math.exp(-e.deltaY / 300));
    };
    const el = box.current;
    addEventListener("keydown", key);
    el?.addEventListener("wheel", wheel, { passive: false });
    return () => {
      removeEventListener("keydown", key);
      el?.removeEventListener("wheel", wheel);
    };
  }, []);

  /** マウスはドラッグで動かす（指はブラウザのスクロールに任せる） */
  const drag = (e: PointerEvent) => {
    const el = box.current;
    if (!el || e.pointerType !== "mouse" || e.button !== 0) return;
    if (e.target === el) return onClose();
    e.preventDefault();
    const from = { x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop };
    const move = (m: PointerEvent) => el.scrollTo(from.x - m.clientX, from.y - m.clientY);
    const stop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
  };

  return (
    <div class="diagram-view" role="dialog" aria-label="図">
      <div class="diagram-view-box" ref={box} onPointerDown={drag}>
        <div class="diagram-view-svg" style={{ width: `${size.w * scale}px`, height: `${size.h * scale}px` }} dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
      <div class="image-view-bar">
        <button class="icon" title="縮小（-）" aria-label="縮小" onClick={() => zoom((s) => s / 1.25)}>
          <Icon name="minus" />
        </button>
        <button class="icon" title="拡大（+）" aria-label="拡大" onClick={() => zoom((s) => s * 1.25)}>
          <Icon name="plus" />
        </button>
        <button class="diagram-view-fit" title="全体を表示（0）" onClick={() => zoom(fit)}>
          全体
        </button>
        <button ref={close} class="icon" title="閉じる（Esc）" aria-label="閉じる" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
    </div>
  );
}
