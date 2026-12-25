import { useEffect, useRef, useState } from "preact/hooks";
import { addCommands } from "../../kit/commands";

const KEY = "split-view";
/** 左右に並べても1行が短くなりすぎない幅。左メニューが引き出しに変わる幅と同じ */
const WIDE = "(min-width: 900px)";

/** 左に Markdown、右に整えた表示を並べるか。この端末に覚え、どのページでも同じにする */
export function useSplit(onChange: () => void) {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) === "1");
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const m = matchMedia(WIDE);
    const check = () => setWide(m.matches);
    m.addEventListener("change", check);
    return () => m.removeEventListener("change", check);
  }, []);
  const toggle = () => {
    onChange();
    localStorage.setItem(KEY, on ? "0" : "1");
    setOn(!on);
  };
  const split = on && wide;
  const label = split ? "左右に並べるのをやめる" : "Markdown と左右に並べる";
  const latest = useRef({ wide, label, toggle });
  latest.current = { wide, label, toggle };
  useEffect(
    () =>
      addCommands(() => {
        const { wide, label, toggle } = latest.current;
        return wide ? [{ label, keys: "split markdown source ぶんかつ 分割 左右 マークダウン ソース 記号 プレビュー", run: toggle }] : [];
      }),
    [],
  );
  return { split, wide, label, toggle };
}
