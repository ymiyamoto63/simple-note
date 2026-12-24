import { type EditorState, StateEffect, StateField, type Text, Transaction } from "@codemirror/state";
import { type EditorView, WidgetType } from "@codemirror/view";
import { editorEnv, type SavedToggles, type ToggleOpenMap } from "./env";
import { markClass } from "./marks";
import { fenceScanner } from "../note/fence";

/** トグル（<details><summary>）。開閉は本文に書かず、人ごと・端末ごとに覚える */
export type Toggle = {
  index: number;
  /** 開閉状態を覚えるときの名前。summary の文字＋同じ文字の何個目か（前にトグルが増減してもずれない） */
  key: string;
  depth: number;
  from: number; // <details> 行の先頭
  to: number; // </details> 行の末尾
  headerTo: number; // summary 行の末尾
  footerFrom: number; // </details> 行の先頭
  summary: string;
  defaultOpen: boolean;
};

const OPEN_RE = /^\s*<details(\s+open)?\s*>\s*(?:<summary>(.*?)<\/summary>\s*)?$/i;
const SUMMARY_RE = /^\s*<summary>(.*?)<\/summary>\s*$/i;
const CLOSE_RE = /^\s*<\/details>\s*$/i;
const TAG = /<[^>]+>/g;
/** 画面に出す文字と、開閉の名前に使う。外した後に残りがまたタグの形になっても、残さない */
function stripTags(s: string): string {
  let out = s;
  for (let before = ""; before !== out; ) {
    before = out;
    out = out.replace(TAG, "");
  }
  return out.trim();
}

export function findToggles(doc: Text): Toggle[] {
  const out: Toggle[] = [];
  const stack: Omit<Toggle, "to" | "footerFrom">[] = [];
  const seen = new Map<string, number>();
  const inFence = fenceScanner();
  let index = 0;
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const text = line.text;
    if (inFence(text)) continue;
    const m = OPEN_RE.exec(text);
    if (m) {
      let summary = m[2];
      let headerTo = line.to;
      if (summary === undefined && i < doc.lines) {
        const next = doc.line(i + 1);
        const s = SUMMARY_RE.exec(next.text);
        if (s) {
          summary = s[1];
          headerTo = next.to;
          i++;
        }
      }
      const label = stripTags(summary ?? "");
      const n = seen.get(label) ?? 0;
      seen.set(label, n + 1);
      stack.push({ index: index++, key: `${label}#${n}`, depth: stack.length + 1, from: line.from, headerTo, summary: summary ?? "詳細", defaultOpen: !!m[1] });
      continue;
    }
    if (CLOSE_RE.test(text) && stack.length) {
      const t = stack.pop()!;
      out.push({ ...t, to: line.to, footerFrom: line.from });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

export const setToggle = StateEffect.define<{ key: string; open: boolean }>();
export const loadToggleState = StateEffect.define<SavedToggles>();

/** 以前の保存形式（トグルの通し番号の配列）を、今の本文のトグル名へ読み替える */
export function migrateToggles(saved: SavedToggles, doc: Text): ToggleOpenMap {
  if (!Array.isArray(saved)) return saved ?? {};
  const out: ToggleOpenMap = {};
  for (const t of findToggles(doc)) {
    const v = saved[t.index];
    if (typeof v === "boolean") out[t.key] = v;
  }
  return out;
}

export const toggleOpen = StateField.define<ToggleOpenMap>({
  create: () => ({}),
  update(v, tr) {
    for (const e of tr.effects) {
      if (e.is(loadToggleState)) v = migrateToggles(e.value, tr.state.doc);
      if (e.is(setToggle)) v = { ...v, [e.value.key]: e.value.open };
    }
    return v;
  },
});

export const isOpen = (state: EditorState, t: Toggle) => state.field(toggleOpen)[t.key] ?? t.defaultOpen;

/**
 * カーソルを人が動かしたか。ページを開いた直後のカーソル（先頭）では、
 * 先頭のトグルや表を生の Markdown に戻さない。
 */
export const hideRaw = StateEffect.define<null>();
export const cursorPlaced = StateField.define<boolean>({
  create: () => false,
  update(v, tr) {
    if (tr.effects.some((e) => e.is(hideRaw))) return false;
    if (tr.selection && tr.annotation(Transaction.userEvent) !== undefined) return true;
    return v;
  },
});

/** スマホなど指で触る画面か。summary の文字をタップしたら開閉する */
const coarsePointer = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export class ToggleWidget extends WidgetType {
  constructor(readonly t: Toggle, readonly open: boolean, readonly marks = "") {
    super();
  }
  eq(o: ToggleWidget) {
    return o.open === this.open && o.marks === this.marks && o.t.summary === this.t.summary && o.t.index === this.t.index && o.t.from === this.t.from && o.t.depth === this.t.depth;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = `cm-toggle depth-${this.t.depth}` + (this.open ? " is-open" : "") + markClass(this.marks);
    const arrow = document.createElement("span");
    arrow.className = "cm-toggle-arrow";
    arrow.setAttribute("role", "button");
    arrow.tabIndex = 0;
    arrow.setAttribute("aria-expanded", String(this.open));
    arrow.onclick = (e) => {
      e.preventDefault();
      flipToggle(view, this.t);
    };
    arrow.onkeydown = (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      flipToggle(view, this.t);
    };
    const label = document.createElement("span");
    label.className = "cm-toggle-summary";
    label.textContent = stripTags(this.t.summary) || "詳細";
    label.onclick = (e) => {
      e.preventDefault();
      // 指で触る画面では、閉じたトグルの文字のタップは開閉（▶ は小さくて押しにくい）。開いていれば編集
      if (!this.open && coarsePointer()) {
        flipToggle(view, this.t);
        return;
      }
      // summary の文字をクリックしたら、そこを編集できるようにする
      view.dispatch({ selection: { anchor: this.t.headerTo - "</summary>".length }, userEvent: "select.pointer" });
      view.focus();
    };
    el.append(arrow, label);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class EmptyBlock extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-toggle-end";
    return el;
  }
}

/** pos が閉じたトグルの中なら、それを開く指示。見せるために開くだけなので、開閉は覚えない */
export function revealEffects(state: EditorState, pos: number): StateEffect<unknown>[] {
  return findToggles(state.doc)
    .filter((t) => pos > t.headerTo && pos < t.to && !isOpen(state, t))
    .map((t) => setToggle.of({ key: t.key, open: true }));
}

export function flipToggle(view: EditorView, drawnAt: Toggle) {
  const { state } = view;
  // 描いた後に中を書き足していると終わりの位置がずれているので、今の本文で調べ直す
  const t = findToggles(state.doc).find((x) => x.key === drawnAt.key) ?? drawnAt;
  const open = !isOpen(state, t);
  const effects: StateEffect<unknown>[] = [setToggle.of({ key: t.key, open })];
  // 閉じる時にカーソルが中（前後の端も含む）にあると生のHTMLが見えたままになるので、外へ出す。
  // 本文の末尾・先頭のトグルで外に行き場がなければ、次にカーソルを動かすまで生のHTMLを隠す
  const inside = state.selection.ranges.some((r) => r.from <= t.to && r.to >= t.from);
  let selection: { anchor: number } | undefined;
  if (!open && inside) {
    if (t.to < state.doc.length) selection = { anchor: t.to + 1 };
    else if (t.from > 0) selection = { anchor: t.from - 1 };
    else effects.push(hideRaw.of(null));
  }
  view.dispatch({ effects, selection });
  const env = view.state.facet(editorEnv);
  env?.toggles.save(view.state.field(toggleOpen));
}
