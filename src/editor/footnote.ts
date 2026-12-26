import type { EditorState } from "@codemirror/state";
import { escapeRe } from "../note/loose";

/** 脚注の中身。無ければ null */
export function footnoteText(state: EditorState, name: string): string | null {
  return new RegExp(`^\\[\\^${escapeRe(name)}\\]:[ \\t]*(.*)$`, "m").exec(state.doc.toString())?.[1]?.trim() ?? null;
}

/** 脚注の番号を押した時の行き先。本文からは中身へ、中身からは最初に使った所へ */
export function footnoteSpot(state: EditorState, name: string, from: number): number | null {
  const mark = `[^${name}]`;
  const text = state.doc.toString();
  const here = state.doc.lineAt(from);
  const atNote = here.text.startsWith(`${mark}:`);
  for (let at = text.indexOf(mark); at >= 0; at = text.indexOf(mark, at + 1)) {
    const note = text[at + mark.length] === ":" && (at === 0 || text[at - 1] === "\n");
    if (note !== atNote) return at;
  }
  return null;
}
