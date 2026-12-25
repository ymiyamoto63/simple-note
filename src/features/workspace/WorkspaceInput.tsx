import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { normalizeWorkspace } from "../../../shared/frontmatter";
import { isImeKey } from "../../kit/ime";
import { searchFold } from "../../../shared/normalize";
import { fitHeight } from "../../kit/util";

/** textarea の型が combobox を許していないので、まとめて渡す */
const combobox = (open: boolean, sel: number): object => ({
  role: "combobox",
  "aria-expanded": open,
  "aria-controls": "ws-options",
  "aria-autocomplete": "list",
  "aria-activedescendant": sel >= 0 ? `ws-option-${sel}` : undefined,
});

type Option = { value: string; kind: "pick" | "none" | "new" };

/**
 * ページの置き場所。押すと今あるワークスペースの一覧が出て、選ぶか、打って絞り込む。無い名前を打てば新しく作る。
 * 長い名前も最後まで見えるよう、題名と同じく折り返す textarea にする（改行は入れさせない）
 */
export function WorkspaceInput({ value, all, onChange }: { value: string; all: string[]; onChange: (v: string) => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** 打っている途中の文字。null = 触っていない */
  const [text, setTextState] = useState<string | null>(null);
  // 選んだ直後の blur が、描き直す前の古い文字で上書きしないように
  const draft = useRef<string | null>(null);
  const setText = (v: string | null) => setTextState((draft.current = v));
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(-1);
  const shown = text ?? value;
  useLayoutEffect(() => fitHeight(input.current), [shown]);

  const options = useMemo<Option[]>(() => {
    if (!open) return [];
    const typed = text?.trim() ? normalizeWorkspace(text) : null;
    const words = searchFold(typed ?? "").split(/[\s/]+/).filter(Boolean);
    const hits = words.length ? all.filter((w) => words.every((q) => searchFold(w).includes(q))) : all;
    return [
      ...hits.map((v): Option => ({ value: v, kind: "pick" })),
      ...(typed && !all.includes(typed) ? [{ value: typed, kind: "new" } as const] : []),
      ...(!typed && value ? [{ value: "", kind: "none" } as const] : []),
    ];
  }, [open, text, all, value]);
  useLayoutEffect(() => list.current?.querySelector(sel >= 0 ? `[data-i="${sel}"]` : ".is-current")?.scrollIntoView({ block: "nearest" }), [sel, open]);

  const done = (next: string | null) => {
    setOpen(false);
    setText(null);
    setSel(-1);
    if (next !== null && next !== value) onChange(next);
  };
  const show = () => {
    if (open) return;
    setOpen(true);
    setSel(-1);
  };

  return (
    <div class="ws-field">
      <textarea
        ref={input}
        class="folder-input"
        rows={1}
        value={shown}
        placeholder="ワークスペース"
        aria-label="ワークスペース"
        title={open ? "" : "ワークスペース（押すと一覧から選べます。「開発/設計」のように / で入れ子にできます）"}
        {...combobox(open, sel)}
        spellcheck={false}
        onClick={(e) => {
          // 押してすぐ打つと置き換わるように。もう一度押せば途中を直せる
          if (!open && text === null) e.currentTarget.select();
          show();
        }}
        onInput={(e) => {
          const el = e.currentTarget;
          if (el.value.includes("\n")) el.value = el.value.replace(/\s*\n\s*/g, " ").trim();
          setText(el.value);
          setOpen(true);
          setSel(-1);
        }}
        onBlur={() => done(draft.current)}
        onKeyDown={(e) => {
          if (isImeKey(e)) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return show();
            const n = options.length;
            if (n) setSel(e.key === "ArrowDown" ? (sel + 1) % n : (sel <= 0 ? n : sel) - 1);
          } else if (e.key === "Enter") {
            e.preventDefault();
            done(options[sel]?.value ?? draft.current); // text は、打った直後だとまだ前の文字のことがある
            e.currentTarget.blur();
          } else if (e.key === "Escape" && (open || text !== null)) {
            e.preventDefault();
            e.stopPropagation();
            done(null);
          }
        }}
      />
      {open && options.length > 0 && (
        // 押した時に入力欄からフォーカスが外れると、選ぶ前に閉じてしまう
        <div class="menu ws-options" id="ws-options" role="listbox" aria-label="ワークスペースの一覧" tabIndex={-1} ref={list} onPointerDown={(e) => e.pointerType === "mouse" && e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
          {options.map((o, i) => {
            const cut = o.value.lastIndexOf("/") + 1;
            return (
              <button
                key={`${o.kind}:${o.value}`}
                id={`ws-option-${i}`}
                data-i={i}
                role="option"
                tabIndex={-1}
                aria-selected={i === sel}
                class={(i === sel ? "is-selected " : "") + (o.kind === "pick" && o.value === value ? "is-current" : "")}
                onClick={() => {
                  done(o.value);
                  input.current?.blur();
                }}
              >
                {o.kind === "none" ? (
                  <span class="muted">ワークスペースから外す</span>
                ) : (
                  <>
                    <span class="muted">{o.value.slice(0, cut)}</span>
                    {o.value.slice(cut)}
                    {o.kind === "new" && <span class="muted"> を新しく作る</span>}
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
