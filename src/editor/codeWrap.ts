import { StateEffect, StateField } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

const WRAP_KEY = "code-nowrap";
export const setNoWrap = StateEffect.define<boolean>();
/** 折り返さないか。端末ごとに覚え、全部のコードに効く */
export const noWrap = StateField.define<boolean>({
  create: () => typeof localStorage === "object" && localStorage.getItem(WRAP_KEY) === "1",
  update: (v, tr) => tr.effects.reduce((on, e) => (e.is(setNoWrap) ? e.value : on), v),
});
export function flipWrap(view: EditorView) {
  const on = !view.state.field(noWrap);
  localStorage.setItem(WRAP_KEY, on ? "1" : "0");
  view.dispatch({ effects: setNoWrap.of(on) });
}
