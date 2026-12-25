import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { fold } from "../../../../shared/normalize";
import { diagramCode, DIAGRAMS, findDiagrams } from "../domain/diagrams";

/** 空の ```mermaid の中で、図の種類を選ぶ補完。何も打っていない時は、開かれた時（/図 の直後）だけ出す */
export function diagramSource(ctx: CompletionContext): CompletionResult | null {
  const { doc } = ctx.state;
  const line = doc.lineAt(ctx.pos);
  if (line.number < 2 || line.number >= doc.lines) return null;
  if (!/^\s*```mermaid\s*$/i.test(doc.line(line.number - 1).text) || !/^\s*```\s*$/.test(doc.line(line.number + 1).text)) return null;
  const raw = line.text.trim();
  if ((!raw && !ctx.explicit) || /\s/.test(raw) || ctx.pos !== line.to) return null;
  // Mermaid の書き方を知っていて種類の名前を打ち切った人の Enter は、ひな形に置き換えない
  if (DIAGRAMS.some((d) => d.word === raw)) return null;
  const options = findDiagrams(fold(raw)).map(
    ({ d }, i): Completion => ({
      label: d.label,
      type: "diagram",
      boost: -i,
      apply: (view: EditorView, _c, from, to) => {
        const { text, cursor } = diagramCode(d);
        view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + cursor }, userEvent: "input.complete" });
      },
    }),
  );
  return options.length ? { from: line.from, filter: false, options } : null;
}
