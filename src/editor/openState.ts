import { foldedRanges, foldEffect, unfoldEffect } from "@codemirror/language";
import { EditorState, type Extension, type StateEffect, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { headingKey, headingsOf } from "../note/headings";
import { editorEnv, type ToggleOpenMap } from "./env";
import { loadToggleState, peek, setToggle, toggleOpen } from "./toggles";

/**
 * トグルの開閉と、畳んだ見出しを、まとめて覚える（人ごと・端末ごと）。本文には書かない。
 * 見出しの名前は、文字＋同じ見出しの何個目か。トグルの名前と重ならないよう、頭に改行を付ける
 */
const MARK = "\n#";

/** 見出しの名前 → 畳む範囲（見出しの行の終わりから、節の最後の文字のある行まで） */
function sections(doc: Text): Map<string, { from: number; to: number }> {
  const out = new Map<string, { from: number; to: number }>();
  const all = headingsOf(doc.toString(), 6);
  const seen = new Map<string, number>();
  all.forEach((h, i) => {
    const name = headingKey(h.text);
    const nth = seen.get(name) ?? 0;
    seen.set(name, nth + 1);
    let last = (all.slice(i + 1).find((x) => x.level <= h.level)?.line ?? doc.lines + 1) - 1;
    while (last > h.line && !doc.line(last).text.trim()) last--;
    if (last > h.line) out.set(`${MARK}${name}#${nth}`, { from: doc.line(h.line).to, to: doc.line(last).to });
  });
  return out;
}

/** 今畳んである見出しの名前 */
export function foldedHeadings(state: EditorState): string[] {
  const starts = new Set<number>();
  foldedRanges(state).between(0, state.doc.length, (from) => void starts.add(from));
  return starts.size ? [...sections(state.doc)].filter(([, r]) => starts.has(r.from)).map(([key]) => key) : [];
}

/** 名前の見出しを畳む指示。doc は畳む時の本文 */
export function foldAgain(doc: Text, keys: string[]): StateEffect<unknown>[] {
  if (!keys.length) return [];
  const all = sections(doc);
  return keys.flatMap((k) => {
    const r = all.get(k);
    return r ? [foldEffect.of(r)] : [];
  });
}

/** 画面で開け閉めした今の状態（トグルと見出し） */
function openStates(state: EditorState): ToggleOpenMap {
  const toggles = Object.entries(state.field(toggleOpen)).filter(([k]) => !k.startsWith(MARK));
  return Object.fromEntries([...toggles, ...foldedHeadings(state).map((k) => [k, false] as const)]);
}

/** pos を隠している見出しなどを開く指示 */
export function unfoldAt(state: EditorState, pos: number): StateEffect<unknown>[] {
  const out: StateEffect<unknown>[] = [];
  foldedRanges(state).between(pos, pos, (from, to) => void (pos > from && pos <= to && out.push(unfoldEffect.of({ from, to }))));
  return out;
}

export const openState: Extension = [
  // 控えが届いたら、前に畳んだ見出しを畳む
  EditorState.transactionExtender.of((tr) => {
    const saved = tr.effects.find((e) => e.is(loadToggleState));
    if (!saved || tr.docChanged || Array.isArray(saved.value)) return null;
    const effects = foldAgain(tr.startState.doc, Object.entries(saved.value as ToggleOpenMap).filter(([k, open]) => k.startsWith(MARK) && !open).map(([k]) => k));
    return effects.length ? { effects } : null;
  }),
  EditorView.updateListener.of((u) => {
    const byHand = u.transactions.some((tr) => tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect) || e.is(setToggle)) && !tr.effects.some((e) => e.is(peek) || e.is(loadToggleState)));
    if (byHand) u.state.facet(editorEnv)?.toggles.save(openStates(u.state));
  }),
];
