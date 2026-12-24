import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { slidesOf } from "./domain/slides";
import { Icon } from "../../kit/icons";

const MIN = 0.55;

/** 発表表示。見出しごとに区切って全画面で映す。はみ出す時は字を小さくし、それでも入らなければスクロールする */
export function SlideView({ title, body, render, onClose }: { title: string; body: string; render: (text: string, done: () => void) => HTMLElement; onClose: () => void }) {
  const slides = useMemo(() => slidesOf(title, body), [title, body]);
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const n = Math.min(at, slides.length - 1); // 映している間に、ほかの人が見出しを消した
  const slide = slides[n];

  const fit = () => {
    const el = box.current;
    if (!el) return;
    let scale = 1;
    do el.style.setProperty("--slide-scale", String(scale));
    while (el.scrollHeight > el.clientHeight + 1 && (scale = Math.round((scale - 0.05) * 100) / 100) >= MIN);
  };
  useLayoutEffect(() => {
    text.current?.replaceChildren(...(slide?.body ? [render(slide.body, fit)] : []));
    if (box.current) box.current.scrollTop = 0;
    fit();
  }, [slide]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.focus();
    let full = false;
    // 全画面にできない端末（iPhone など）では、画面いっぱいに出すだけにする
    el.requestFullscreen?.().then(() => (full = true), () => {});
    const left = () => full && !document.fullscreenElement && onClose();
    document.addEventListener("fullscreenchange", left);
    addEventListener("resize", fit);
    return () => {
      document.removeEventListener("fullscreenchange", left);
      removeEventListener("resize", fit);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  const go = (i: number) => setAt(Math.max(0, Math.min(slides.length - 1, i)));
  // 描いた後まで待つと、続けて押したキーが1つ前の番号で動く
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const onButton = e.target instanceof HTMLElement && !!e.target.closest("button, a");
      if (e.key === "Escape") onClose();
      else if (["ArrowRight", "PageDown"].includes(e.key) || ([" ", "Enter"].includes(e.key) && !onButton)) go(n + 1);
      else if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) go(n - 1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(slides.length - 1);
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  return (
    <div class="slides" ref={root} role="dialog" aria-label="発表" tabIndex={-1}>
      <div class={"slide" + (n ? "" : " is-title")} ref={box}>
        <h1>{slide?.title}</h1>
        <div ref={text} />
      </div>
      <div class="slides-bar">
        <button class="icon" title="前へ（←）" aria-label="前へ" disabled={!n} onClick={() => go(n - 1)}>
          <Icon name="back" />
        </button>
        <span aria-live="polite">
          {n + 1} / {slides.length}
        </span>
        <button class="icon" title="次へ（→）" aria-label="次へ" disabled={n === slides.length - 1} onClick={() => go(n + 1)}>
          <Icon name="chevron" />
        </button>
        <button class="icon" title="終わる（Esc）" aria-label="終わる" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
    </div>
  );
}
