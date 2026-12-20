import { useEffect, useState } from "preact/hooks";

// デモ版（Artifact の枠の中）は URL のパスを変えられないので、#p-ID の形のハッシュで画面を切り替える
const HASH_MODE = import.meta.env.VITE_DEMO === "1";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function currentPath(): string {
  if (!HASH_MODE) return location.pathname;
  const h = location.hash.slice(1);
  if (h.startsWith("p-")) return `/p/${h.slice(2).split("~")[0]}`;
  if (h === "trash") return "/trash";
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
    if (HASH_MODE) history.replaceState(null, "", `#p-${id}${a ? "~" + a : ""}`);
    else history.replaceState(null, "", `/p/${id}${a ? "#" + a : ""}`);
  } catch {
    /* 枠の中で使えない時は何もしない */
  }
}

export function navigate(path: string, replace = false) {
  const [base, anchor = ""] = path.split("#");
  if (HASH_MODE) {
    const hash = base.startsWith("/p/") ? `#p-${base.slice(3)}${anchor ? "~" + anchor : ""}` : base === "/trash" ? "#trash" : "";
    if (hash === location.hash || (!hash && !location.hash)) return;
    if (replace) {
      try {
        history.replaceState(null, "", hash || location.pathname + location.search);
      } catch {
        location.hash = hash;
      }
    } else location.hash = hash || "home";
    emit();
    return;
  }
  if (path === location.pathname + location.search + (location.hash || "")) return;
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  emit();
}
addEventListener("popstate", emit);
if (HASH_MODE) addEventListener("hashchange", emit);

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
