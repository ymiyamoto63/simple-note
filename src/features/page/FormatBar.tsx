import type { EditorView } from "@codemirror/view";
import { useEffect, useRef, useState } from "preact/hooks";

type Format = typeof import("../../editor").FORMATS;

/** スマホで本文を書いている間、キーボードのすぐ上に出す書式のボタン。指で操作する端末だけ */
export function FormatBar({ view, formats }: { view: () => EditorView | null; formats: Format }) {
  const [on, setOn] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!matchMedia("(pointer: coarse)").matches) return;
    // 表のセルや題名を書いている時は出さない
    const check = () => {
      const body = view()?.contentDOM;
      setOn(!!body && document.activeElement === body);
    };
    const later = () => setTimeout(check);
    addEventListener("focusin", check);
    addEventListener("focusout", later);
    check();
    return () => {
      removeEventListener("focusin", check);
      removeEventListener("focusout", later);
    };
  }, []);
  // 画面のキーボードは fixed の要素を隠すので、見えている範囲の下端に合わせる
  useEffect(() => {
    const vv = window.visualViewport;
    if (!on || !vv) return;
    const place = () => {
      if (bar.current) bar.current.style.bottom = `${Math.max(0, innerHeight - vv.height - vv.offsetTop)}px`;
    };
    place();
    vv.addEventListener("resize", place);
    vv.addEventListener("scroll", place);
    return () => {
      vv.removeEventListener("resize", place);
      vv.removeEventListener("scroll", place);
    };
  }, [on]);
  if (!on) return null;
  return (
    <div class="format-bar" role="toolbar" aria-label="書式" ref={bar}>
      {formats.map((f) => (
        <button
          key={f.label}
          type="button"
          onMouseDown={(e) => e.preventDefault()} // 本文の選択とキーボードを保つ
          onClick={() => {
            const v = view();
            if (v) f.run(v);
          }}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}
