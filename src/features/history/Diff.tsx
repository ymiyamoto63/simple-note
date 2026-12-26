import { useMemo, useState } from "preact/hooks";
import { foldSame, lineDiff } from "../../note/merge";

/** 前の本文（a）から後の本文（b）への変更。変わっていない所は、変わった所の前後だけを残してたたむ */
export function Diff({ a, b }: { a: string; b: string }) {
  const groups = useMemo(() => foldSame(lineDiff(a, b)), [a, b]);
  const [open, setOpen] = useState(new Set<number>());
  if (a === b) return <p class="muted">本文は今の版と同じです</p>;
  return (
    <div class="diff">
      {groups.map((g, i) =>
        g.hidden && !open.has(i) ? (
          <button key={i} class="diff-fold" onClick={() => setOpen(new Set(open).add(i))}>
            変わっていない{g.lines.length}行を表示
          </button>
        ) : (
          g.lines.map((d, j) => (
            <div key={`${i}:${j}`} class={`diff-${d.kind}`}>
              {d.kind === "add" ? "+ " : d.kind === "del" ? "− " : "  "}
              {d.text}
            </div>
          ))
        ),
      )}
    </div>
  );
}
