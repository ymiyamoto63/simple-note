import { state } from "./state";

/**
 * 最近開いたページの、取り消しの記録（エディタの状態）。別のページから戻っても、再読み込みしても Ctrl+Z で戻せるように控える。
 * 本文が入っているので、置くのはこのタブの間だけの場所（sessionStorage）にし、ログアウトで消す。
 */
const KEY = "undo-states";
const MAX_PAGES = 20;
/** sessionStorage の上限（多くは500万字）に対して、ほかの控えの分を残す */
const MAX_CHARS = 2_000_000;

type Saved = { me: string; pages: [id: string, saved: unknown][] };
let states: Map<string, unknown> | null = null;
let closed = false;

function all(): Map<string, unknown> {
  if (states) return states;
  states = new Map();
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Saved | null;
    if (kept?.me === state.me) states = new Map(kept.pages);
    sessionStorage.removeItem(KEY);
  } catch {
    /* 使えない環境や壊れた控えなら、無かったことにする */
  }
  return states;
}

export const undoStateOf = (id: string) => all().get(id);

/** saved が無ければ忘れる（消したページ） */
export function keepUndoState(id: string, saved: unknown) {
  const m = all();
  m.delete(id); // 新しい順を保つ
  if (saved) m.set(id, saved);
  const [oldest] = m.keys();
  if (oldest !== undefined && m.size > MAX_PAGES) m.delete(oldest);
}

/** 画面を閉じる・再読み込みする時に、新しい物から入るだけ残す */
export function storeUndoStates() {
  if (closed) return;
  const pages: string[] = [];
  let size = 0;
  for (const entry of [...all()].reverse()) {
    const text = JSON.stringify(entry);
    size += text.length;
    if (size > MAX_CHARS) break;
    pages.unshift(text);
  }
  try {
    sessionStorage.setItem(KEY, `{"me":${JSON.stringify(state.me)},"pages":[${pages.join()}]}`);
  } catch {
    /* 入らなければ残さない */
  }
}

/** ログアウトした・別の人になった。この後の再読み込みでも残さない */
export function dropUndoStates() {
  closed = true;
  states = new Map();
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* 使えない環境では、もともと残っていない */
  }
}
