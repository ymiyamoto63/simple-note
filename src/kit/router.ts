import { useEffect, useState } from "preact/hooks";

// デモ版（Artifact の枠の中）は URL のパスを変えられないので、#p-ID の形のハッシュで画面を切り替える
const HASH_MODE = import.meta.env.VITE_DEMO === "1";

/** ページ以外の画面 */
const SCREENS = new Set(["/trash", "/tasks", "/decisions", "/settings", "/profile", "/members", "/help", "/minutes", "/timesheet"]);

const listeners = new Set<() => void>();

// ---- 読んでいた位置 ----
// 「戻る・進む」と再読み込みで、離れた時の位置に戻す。履歴の1件ごとに、このタブの間だけ覚える。
// ブラウザ任せ（scrollRestoration = auto）だと、本文を描く前に戻そうとしてずれるので自分でやる
/** y は画面の位置。本文の途中なら、画面の一番上に見えていた行の文字位置 pos と、その行の上端の位置 dy も持つ */
export type ScrollSpot = { y: number; pos?: number; dy?: number };
const SPOTS_KEY = "scroll-spots";
const MAX_SPOTS = 100;
let spots: Record<string, ScrollSpot> = {};
try {
  spots = JSON.parse(sessionStorage.getItem(SPOTS_KEY) ?? "{}");
  history.scrollRestoration = "manual";
} catch {
  /* 使えない環境では覚えないだけ */
}
const newKey = () => Math.random().toString(36).slice(2, 10);
const keyOf = (): string | undefined => (HASH_MODE ? location.hash || "#" : (history.state as { k?: string } | null)?.k);
function markEntry(): string {
  const k = newKey();
  try {
    if (!HASH_MODE) history.replaceState({ ...history.state, k }, "");
  } catch {
    /* noop */
  }
  return keyOf() ?? k;
}
let entry = keyOf() ?? markEntry();
let restore: ScrollSpot | null = spots[entry] ?? null;
let probe: (() => ScrollSpot) | null = null;

/** 今の位置の測り方。本文は行の高さが後から決まるので、エディタに行で答えてもらう */
export function setScrollProbe(fn: (() => ScrollSpot) | null) {
  probe = fn;
}
/** 戻る・進む・再読み込みで開いた時の、前の位置（1回だけ渡す） */
export function takeRestore() {
  const r = restore;
  restore = null;
  return r;
}
function saveSpot() {
  const spot = probe?.() ?? { y: scrollY };
  delete spots[entry]; // 新しい順を保つ
  spots[entry] = spot;
  const keys = Object.keys(spots);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SPOTS))) delete spots[k];
  try {
    sessionStorage.setItem(SPOTS_KEY, JSON.stringify(spots));
  } catch {
    /* noop */
  }
}
addEventListener("pagehide", saveSpot);
/** 戻る・進む（または URL を直接書き換えた） */
function onTravel() {
  const k = keyOf();
  if (k !== undefined && k === entry) return emit();
  saveSpot();
  entry = k ?? markEntry();
  restore = spots[entry] ?? null;
  emit();
}

const emit = () => listeners.forEach((l) => l());

export function currentPath(): string {
  if (!HASH_MODE) return location.pathname;
  const h = location.hash.slice(1);
  if (h.startsWith("p-")) return `/p/${h.slice(2).split("~")[0]}`;
  if (h.startsWith("w-")) return `/w/${h.slice(2)}`;
  if (SCREENS.has(`/${h}`)) return `/${h}`;
  return "/";
}

/** ページ内の見出しの位置（URL の # の後ろ。デモでは #p-ID~見出し） */
export function currentAnchor(): string {
  try {
    if (!HASH_MODE) return decodeURIComponent(location.hash.slice(1));
    const h = location.hash.slice(1);
    const i = h.indexOf("~");
    return h.startsWith("p-") && i > 0 ? decodeURIComponent(h.slice(i + 1)) : "";
  } catch {
    return "";
  }
}

/** Teams やメールに貼る用の、そのページ（と見出し）を直接開く URL */
export function pageUrl(id: string, heading?: string) {
  const a = heading ? encodeURIComponent(heading) : "";
  if (HASH_MODE) return `${location.href.split("#")[0]}#p-${id}${a ? "~" + a : ""}`;
  return `${location.origin}/p/${id}${a ? "#" + a : ""}`;
}

/** 今のページのまま、URL の見出し部分だけ差し替える（履歴は増やさない） */
export function setAnchor(id: string, heading: string) {
  const a = heading ? encodeURIComponent(heading) : "";
  try {
    if (HASH_MODE) {
      history.replaceState(null, "", `#p-${id}${a ? "~" + a : ""}`);
      entry = keyOf() ?? newKey();
    } else history.replaceState(history.state, "", `/p/${id}${a ? "#" + a : ""}`);
  } catch {
    /* 枠の中で使えない時は何もしない */
  }
}

/** アプリの中の path（/p/ID や /p/ID#見出し）を、新しいタブで開く */
export function openTab(path: string) {
  const [, id, anchor = ""] = /^\/p\/([^#]+)(?:#(.*))?$/.exec(path) ?? [];
  let heading = anchor;
  try {
    heading = decodeURIComponent(anchor);
  } catch {
    /* そのまま */
  }
  open(id ? pageUrl(id, heading) : path, "_blank", "noopener");
}

/** 押した時に、別のタブで開くか（Ctrl/⌘ を押しながら、または中ボタン） */
export const wantsTab = (e: MouseEvent) => e.button === 1 || e.metaKey || e.ctrlKey;

export function navigate(path: string, replace = false) {
  const [base = "", anchor = ""] = path.split("#");
  if (HASH_MODE) {
    const hash = base.startsWith("/p/") ? `#p-${base.slice(3)}${anchor ? "~" + anchor : ""}` : base.startsWith("/w/") ? `#w-${base.slice(3)}` : SCREENS.has(base) ? `#${base.slice(1)}` : "";
    if (hash === location.hash || (!hash && !location.hash)) return;
    saveSpot();
    restore = null;
    if (replace) {
      try {
        history.replaceState(null, "", hash || location.pathname + location.search);
      } catch {
        location.hash = hash;
      }
    } else location.hash = hash || "home";
    entry = keyOf() ?? newKey();
    emit();
    return;
  }
  if (path === location.pathname + location.search + (location.hash || "")) return;
  restore = null;
  if (replace) history.replaceState(history.state, "", path);
  else {
    saveSpot();
    entry = newKey();
    history.pushState({ k: entry }, "", path);
  }
  emit();
}
addEventListener("popstate", onTravel);
if (HASH_MODE) addEventListener("hashchange", onTravel);

export function useAnchor() {
  const [a, setA] = useState(currentAnchor());
  useEffect(() => {
    const l = () => setA(currentAnchor());
    listeners.add(l);
    addEventListener("hashchange", l);
    return () => {
      listeners.delete(l);
      removeEventListener("hashchange", l);
    };
  }, []);
  return a;
}

export function usePath() {
  const [path, setPath] = useState(currentPath());
  useEffect(() => {
    const l = () => setPath(currentPath());
    listeners.add(l);
    return () => listeners.delete(l);
  }, []);
  return path;
}
