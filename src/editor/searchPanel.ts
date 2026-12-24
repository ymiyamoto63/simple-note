import { EditorState, type Extension, Prec } from "@codemirror/state";
import { type EditorView, type Panel, runScopeHandlers, type ViewUpdate } from "@codemirror/view";
import { closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, search, SearchQuery, setSearchQuery } from "@codemirror/search";
import { loosePattern } from "../note/find";
import { isImeKey } from "../kit/ime";

/**
 * ページ内の検索と置換（Ctrl+F）。Cmd+K と同じく、全角半角・大文字小文字・かなカナを区別せずに探す。
 * CodeMirror の検索はこの区別をなくせないので、入力した言葉を「どの書き方にも合う」正規表現に直して渡す。
 */
type Input = { text: string; replace: string; exact: boolean };
/** このパネルが作った検索。それ以外（選んだ文字で開いた時など）は入力欄に取り込んで作り直す */
const made = new WeakMap<SearchQuery, Input>();
const MAX_COUNT = 1000;

function toQuery(i: Input) {
  const q = new SearchQuery({
    search: i.exact ? i.text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&") : loosePattern(i.text),
    regexp: true,
    caseSensitive: i.exact,
    literal: true,
    replace: i.replace.replace(/\$/g, "$$$$"),
  });
  made.set(q, i);
  return q;
}

function el<K extends "div" | "span" | "label" | "input" | "button">(tag: K, cls: string, attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function createPanel(view: EditorView): Panel {
  const find = el("input", "find-input", { type: "text", placeholder: "ページ内を検索", "aria-label": "ページ内を検索" });
  find.setAttribute("main-field", "true");
  const count = el("span", "find-count");
  count.setAttribute("role", "status");
  const button = (text: string, title: string, run: () => void, cls = "") => {
    const b = el("button", cls, { type: "button", title, "aria-label": title });
    b.textContent = text;
    b.onclick = run;
    return b;
  };
  const exact = el("input", "", { type: "checkbox" });
  const exactLabel = el("label", "find-exact", { title: "全角半角・大文字小文字・ひらがなカタカナの違いを区別します" });
  exactLabel.append(exact, "区別する");
  const replace = el("input", "find-input", { type: "text", placeholder: "置き換える言葉", "aria-label": "置き換える言葉" });
  const row2 = el("div", "find-row");
  const showReplace = (on: boolean) => {
    row2.hidden = !on;
    toggle.setAttribute("aria-expanded", String(on));
  };
  const toggle = button("置換", "置換の欄を開く・閉じる", () => {
    showReplace(!!row2.hidden);
    if (!row2.hidden) replace.focus();
  });

  const commit = () => view.dispatch({ effects: setSearchQuery.of(toQuery({ text: find.value, replace: replace.value, exact: exact.checked })) });
  find.oninput = replace.oninput = exact.onchange = commit;

  const refresh = () => {
    const q = getSearchQuery(view.state);
    if (!q.valid) {
      count.textContent = "";
      return;
    }
    const sel = view.state.selection.main;
    let n = 0;
    let at = 0;
    const cur = q.getCursor(view.state);
    for (let r = cur.next(); !r.done && n < MAX_COUNT; r = cur.next()) {
      n++;
      if (r.value.from === sel.from && r.value.to === sel.to) at = n;
    }
    count.textContent = !n ? "見つかりません" : `${at ? `${at} / ` : ""}${n >= MAX_COUNT ? `${MAX_COUNT}件以上` : `${n}件`}`;
  };
  /** 今の検索を入力欄に写す */
  const adopt = () => {
    const q = getSearchQuery(view.state);
    const own = made.get(q);
    if (own) {
      if (find.value !== own.text) find.value = own.text;
      if (replace.value !== own.replace) replace.value = own.replace;
      exact.checked = own.exact;
      return refresh();
    }
    find.value = q.search;
    // 更新の途中では書き換えられないので、終わってから自分の検索に直す
    queueMicrotask(() => dom.isConnected && commit());
  };

  const row1 = el("div", "find-row");
  row1.append(
    find,
    count,
    button("↑", "前を検索（Shift+Enter）", () => findPrevious(view), "find-step"),
    button("↓", "次を検索（Enter）", () => findNext(view), "find-step"),
    exactLabel,
    toggle,
    button("×", "閉じる（Esc）", () => closeSearchPanel(view), "find-close"),
  );
  row2.append(replace, button("置き換え", "今の1件を置き換えて次へ", () => replaceNext(view)), button("すべて置き換え", "ページ内のすべてを置き換え", () => replaceAll(view)));
  showReplace(false);
  const dom = el("div", "find-panel");
  dom.append(row1, row2);
  dom.onkeydown = (e) => {
    if (isImeKey(e)) return; // 日本語の変換を決める Enter では動かさない
    if (runScopeHandlers(view, e, "search-panel")) e.preventDefault();
    else if (e.key === "Enter" && e.target === find) {
      e.preventDefault();
      (e.shiftKey ? findPrevious : findNext)(view);
    } else if (e.key === "Enter" && e.target === replace) {
      e.preventDefault();
      replaceNext(view);
    }
  };
  return {
    dom,
    mount() {
      adopt();
      find.select();
    },
    update(u: ViewUpdate) {
      if (u.transactions.some((tr) => tr.effects.some((e) => e.is(setSearchQuery)))) adopt();
      else if (u.docChanged || u.selectionSet) refresh();
    },
  };
}

export const searchPanel: Extension = [
  search({ createPanel, literal: true }),
  Prec.low(
    EditorState.phrases.of({
      "Go to line": "移動する行",
      go: "移動",
      close: "閉じる",
      "current match": "見つかった場所",
      "on line": "行",
      "replaced $ matches": "$件を置き換えました",
      "replaced match on line $": "$行目を置き換えました",
    }),
  ),
];
