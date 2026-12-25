import { startCompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import type { Text } from "@codemirror/state";
import { type EditorView, WidgetType } from "@codemirror/view";
import { dayKey } from "../note/calendar";
import { monthsLater, staleOf } from "../features/review/domain/stale";
import { DEFAULT_TYPE, type Okf, okfList, okfText, readOkf } from "../../shared/okf";

/**
 * 本文の先頭のメタデータ（OKF）。カーソルが外にある間は1つの帯にまとめて見せ、押すと元の YAML に戻る。
 */

/** to = 閉じる --- の行末、body = 本文の最初の行の先頭 */
type Range = { okf: Okf; to: number; body: number };
const cache = new WeakMap<Text, Range | null>();
export function okfRange(doc: Text): Range | null {
  if (doc.line(1).text !== "---") return null;
  let r = cache.get(doc);
  if (r === undefined) {
    const okf = readOkf(doc.sliceString(0, Math.min(doc.length, 20_000)));
    r = okf && { okf, to: okf.end === doc.length && doc.line(doc.lines).length ? okf.end : okf.end - 1, body: okf.end };
    cache.set(doc, r);
  }
  return r;
}

const STATUS: [string, string][] = [
  ["draft", "下書き"],
  ["stable", "確定"],
  ["deprecated", "廃止"],
];
const TYPES = [DEFAULT_TYPE, "設計書", "仕様書", "議事録", "手順書", "作業記録", "調査メモ", "決定記録", "用語"];
const KEYS: [string, string][] = [
  ["type", "種類"],
  ["description", "1文の説明"],
  ["status", "下書き・確定・廃止"],
  ["resource", "対象のURL"],
  ["stale_after", "見直す日"],
  ["superseded_by", "置き換え先"],
];

export class OkfWidget extends WidgetType {
  constructor(readonly source: string, readonly okf: Okf, readonly cls: string) {
    super();
  }
  eq(o: OkfWidget) {
    return o.source === this.source && o.cls === this.cls;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "cm-okf" + this.cls;
    el.title = "ページ情報（OKF）を編集";
    const add = (cls: string, text: string) => {
      const s = document.createElement("span");
      s.className = cls;
      s.textContent = text;
      el.append(s);
    };
    add("cm-okf-type", okfText(this.okf, "type") || DEFAULT_TYPE);
    const status = okfText(this.okf, "status");
    if (status) add(`cm-okf-status is-${STATUS.some(([k]) => k === status) ? status : "other"}`, STATUS.find(([k]) => k === status)?.[1] ?? status);
    const stale = staleOf(this.okf);
    if (stale && !stale.at) add("cm-okf-status is-stale", `見直す日を確認: ${stale.raw}`);
    else if (stale?.at && Date.now() >= +stale.at) add("cm-okf-status is-stale", "見直しの時期です");
    else if (stale?.at) add("cm-okf-status", `見直し ${stale.at.getFullYear()}/${stale.at.getMonth() + 1}/${stale.at.getDate()}`);
    for (const t of okfList(this.okf, "tags")) add("cm-okf-tag", t);
    const text = okfText(this.okf, "description");
    if (text) add("cm-okf-desc", text);
    el.onclick = (e) => {
      e.preventDefault();
      editOkf(view);
    };
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** ページ情報を書く。まだ無ければ、ひな形を本文の先頭に入れる */
export function editOkf(view: EditorView) {
  const r = okfRange(view.state.doc);
  if (r) view.dispatch({ selection: { anchor: view.state.doc.line(2).to }, userEvent: "select.pointer", scrollIntoView: true });
  else view.dispatch({ changes: { from: 0, insert: "---\ntype: \ndescription: \nstatus: draft\n---\n" }, selection: { anchor: "---\ntype: ".length }, userEvent: "input", scrollIntoView: true });
  view.focus();
  if (!r) setTimeout(() => view.hasFocus && startCompletion(view));
}

/** ページ情報の中で、項目の名前と値の候補を出す */
export function okfSource(ctx: CompletionContext): CompletionResult | null {
  const r = okfRange(ctx.state.doc);
  if (!r || ctx.pos >= r.to) return null;
  const line = ctx.state.doc.lineAt(ctx.pos);
  if (line.number === 1) return null;
  const before = line.text.slice(0, ctx.pos - line.from);
  const [, key, typed = ""] = /^(type|status|stale_after):\s*(\S*)$/.exec(before) ?? [];
  const pick = (list: [string, string][], typed: string, tail = ""): CompletionResult | null => {
    const options = list.map(([label, detail], i): Completion => ({ label, detail, boost: -i, apply: label + tail }));
    return { from: ctx.pos - typed.length, options };
  };
  if (key === "stale_after") return pick([3, 6, 12].map((n) => [dayKey(monthsLater(n)), n === 12 ? "1年後" : `${n}か月後`]), typed);
  if (key) return pick(key === "type" ? TYPES.map((t) => [t, ""]) : STATUS, typed);
  if (!/^[a-z_]*$/.test(before) || (!before && !ctx.explicit)) return null;
  return pick(KEYS.filter(([k]) => !r.okf.entries.some((e) => e.key === k)), before, ": ");
}
