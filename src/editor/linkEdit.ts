import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { searchFold } from "../../shared/normalize";
import { isImeKey } from "../kit/ime";
import { toast } from "../kit/toast";
import { linkTo } from "../note/pasteUrl";
import { envOf } from "./env";

/** 本文のリンクを、記号を見せずにその場で直す小窓。リンクに出る小窓（linkPreview.ts）と、リンクの中での Ctrl+Alt+9 から開く */

/** source は本文に書いてあるまま。bare は URL だけが書いてある物（表示名が無い） */
export type LinkSpot = { from: number; to: number; source: string; label: string; href: string; bare: boolean };

export function linkAt(state: EditorState, pos: number): LinkSpot | null {
  const { doc } = state;
  for (let n = syntaxTree(state).resolveInner(pos, 1) as ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null; n; n = n.parent) {
    if (n.name === "Image") return null;
    const spot = { from: n.from, to: n.to, source: doc.sliceString(n.from, n.to) };
    if (n.name === "Link") {
      const [open, close] = n.getChildren("LinkMark");
      const url = n.getChild("URL");
      if (!open || !close || !url || n.getChild("Image")) return null;
      return { ...spot, label: doc.sliceString(open.to, close.from), href: doc.sliceString(url.from, url.to), bare: false };
    }
    if ((n.name === "URL" || n.name === "Autolink") && n.parent?.name !== "Link" && n.parent?.name !== "Image" && n.parent?.name !== "Autolink") {
      const href = spot.source.replace(/^<|>$/g, "");
      return { ...spot, label: href, href, bare: true };
    }
  }
  return null;
}

/** 開いている間に本文が動いていても、同じリンクを書き換える。見つからなければ何もしない */
export function replaceLink(view: EditorView, link: LinkSpot, insert: string) {
  const { doc } = view.state;
  let { from } = link;
  if (doc.sliceString(from, from + link.source.length) !== link.source) {
    const text = doc.toString();
    from = text.indexOf(link.source);
    if (from < 0 || text.includes(link.source, from + 1)) return toast("その間に本文が変わったので、直せませんでした。もう一度リンクから開いてください");
  }
  if (insert !== link.source) view.dispatch({ changes: { from, to: from + link.source.length, insert }, userEvent: "input" });
}

const clean = (label: string) => label.replace(/[[\]\n]/g, "").trim();
/** 行き先に打った文字が URL なら、本文に書く形にする。違えば null（ページの名前とみなす） */
export function urlOf(text: string): string | null {
  const s = text.trim();
  if (/\s/.test(s)) return null;
  const own = s.startsWith(`${location.origin}/`) ? s.slice(location.origin.length) : s;
  if (/^(?:https?:\/\/|mailto:|\/[pf]\/)./i.test(own)) return own;
  return /^www\../i.test(own) ? `https://${own}` : null;
}

let close = () => {};

/** 直す欄を place の下に開く */
export function editLink(view: EditorView, link: LinkSpot, place: DOMRect, focusBack = false) {
  close();
  const env = envOf(view.state);
  const pageOf = (href: string) => {
    const id = /^\/p\/([\w-]+)/.exec(href)?.[1];
    return id ? [...env.pages()].find((p) => p.id === id) : undefined;
  };
  const isFile = link.href.startsWith("/f/");
  /** 選んである行き先。打ち直している間は null */
  let href: string | null = link.href;
  const shown = pageOf(link.href)?.title.trim();

  const box = document.createElement("form");
  box.className = "link-edit";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "リンクを直す");
  const field = (name: string, value: string) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.value = value;
    input.autocomplete = "off";
    label.append(name, input);
    box.append(label);
    return input;
  };
  const name = field("表示名", link.bare ? "" : link.label);
  if (link.bare) name.placeholder = "空なら URL のまま";
  const dest = isFile ? null : field("行き先", shown || link.href);
  if (dest) dest.placeholder = "URL か、ページの名前";
  const list = document.createElement("div");
  list.className = "link-edit-pages";
  const note = document.createElement("p");
  note.className = "link-edit-note";
  note.setAttribute("role", "alert");
  const row = document.createElement("div");
  row.className = "link-edit-row";
  const button = (text: string, type: "submit" | "button") => {
    const b = document.createElement("button");
    b.type = type;
    b.textContent = text;
    row.append(b);
    return b;
  };
  button("保存", "submit").className = "primary";
  const cancel = button("やめる", "button");
  box.append(list, note, row);

  const suggest = () => {
    list.replaceChildren();
    const q = searchFold(dest?.value.trim() ?? "");
    if (href !== null || !q) return;
    const found = [...env.pages()].filter((p) => p.id !== env.pageId && searchFold(p.title).includes(q)).sort((a, b) => a.title.length - b.title.length);
    for (const p of found.slice(0, 6)) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = p.title || "無題";
      if (p.folder) b.append(Object.assign(document.createElement("small"), { textContent: p.folder }));
      b.onclick = () => {
        href = `/p/${p.id}`;
        if (dest) dest.value = p.title;
        // 表示名が前の行き先の名前のままなら、一緒に変える
        if (!name.value.trim() || name.value === shown) name.value = clean(p.title);
        suggest();
        note.textContent = "";
        name.focus();
      };
      list.append(b);
    }
  };
  if (dest)
    dest.oninput = () => {
      href = urlOf(dest.value);
      note.textContent = "";
      suggest();
    };

  const outside = (e: Event) => void (e.target instanceof Node && !box.contains(e.target) && close());
  close = () => {
    close = () => {};
    box.remove();
    removeEventListener("pointerdown", outside, true);
    if (focusBack && view.dom.isConnected) view.focus();
  };
  cancel.onclick = () => close();
  box.onkeydown = (e) => {
    e.stopPropagation(); // 後ろの画面のショートカットを動かさない
    if (isImeKey(e)) {
      if (e.key === "Enter") e.preventDefault();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  box.onsubmit = (e) => {
    e.preventDefault();
    const only = list.querySelectorAll("button");
    if (href === null && only.length === 1) only[0]?.click();
    if (href === null) {
      note.textContent = only.length ? "ページを上から選んでください" : "URL を入れるか、ページの名前を打って選んでください";
      return;
    }
    const label = clean(name.value);
    const next = !label && /^https?:/i.test(href) ? href : linkTo(label || clean(pageOf(href)?.title ?? "") || href, href);
    close();
    replaceLink(view, link, next);
  };
  addEventListener("pointerdown", outside, true);
  document.body.append(box);
  putNear(box, place);
  name.focus();
  name.select();
}

/** 小窓を、place のすぐ下（入らなければ上）に置く */
export function putNear(box: HTMLElement, place: DOMRect) {
  const b = box.getBoundingClientRect();
  const below = place.bottom + 6 + b.height <= innerHeight || place.top < b.height + 12;
  box.style.left = `${Math.max(8, Math.min(place.left, innerWidth - b.width - 8))}px`;
  box.style.top = `${below ? place.bottom + 6 : place.top - b.height - 6}px`;
}

/** カーソルのあるリンクを直す。リンクの中でなければ false */
export function editLinkAtCursor(view: EditorView): boolean {
  const { head } = view.state.selection.main;
  const link = linkAt(view.state, head);
  const at = link && view.coordsAtPos(head);
  if (!at) return false;
  editLink(view, link, new DOMRect(at.left, at.top, 0, at.bottom - at.top), true);
  return true;
}

/** ページを離れる時 */
export const closeLinkEdit = () => close();
