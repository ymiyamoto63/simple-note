import { useRef } from "preact/hooks";
import { isImeKey } from "../../kit/ime";

/** Enter で確定、Esc で取り消し（null）。フォーカスが外れたら確定 */
export function NameInput({ initial, placeholder, onDone }: { initial: string; placeholder?: string; onDone: (v: string | null) => void }) {
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      class="ws-input"
      value={initial}
      placeholder={placeholder}
      maxLength={100}
      ref={(el) => {
        if (el && document.activeElement !== el) {
          el.focus();
          el.select();
        }
      }}
      onKeyDown={(e) => {
        if (isImeKey(e)) return;
        if (e.key === "Enter") {
          // 確定で新しいページの題名欄にフォーカスが移るので、この Enter が改行（→空白）として題名に入らないようにする
          e.preventDefault();
          finish((e.target as HTMLInputElement).value);
        }
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish((e.target as HTMLInputElement).value)}
    />
  );
}
