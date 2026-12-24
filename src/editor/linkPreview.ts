import { ViewPlugin } from "@codemirror/view";
import { readOkf } from "../../shared/okf";
import { fenceScanner } from "../lib/fence";
import { findHeading } from "../lib/headings";
import { isBlankNote } from "../lib/newNote";
import { markdownToHtml } from "./copyHtml";
import { editorEnv } from "./env";

/** ページへのリンクにマウスを載せると、行き先の冒頭（見出しへのリンクならその節）を小窓で見せる */

const WAIT = 350;
const LINES = 14;

/** 小窓に出す部分。作成日時の行とメタデータは飛ばし、コードブロックの途中で切れたら閉じる */
export function excerpt(body: string, heading = ""): string {
  const at = heading ? findHeading(body, heading) : null;
  let lines = (at ? body.split("\n").slice(at.line - 1) : body.slice(readOkf(body)?.end ?? 0).split("\n")).map((l) => (l.length > 300 ? l.slice(0, 300) + "…" : l));
  if (!at && lines[0]?.trim() && isBlankNote(lines[0])) lines = lines.slice(1);
  while (lines.length && !lines[0].trim()) lines.shift();
  const more = lines.length > LINES;
  lines = lines.slice(0, LINES);
  const inFence = fenceScanner();
  let open = "";
  for (const l of lines) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(l)?.[1];
    if (!inFence(l)) open = "";
    else if (mark && !open) open = mark;
    else if (mark && mark[0] === open[0] && mark.length >= open.length) open = "";
  }
  return lines.join("\n").trimEnd() + (open ? `\n${open}` : "") + (more ? "\n\n…" : "");
}

export const linkPreview = ViewPlugin.define((view) => {
  let timer = 0;
  let box: HTMLElement | null = null;
  let over: Element | null = null;
  const hide = () => {
    clearTimeout(timer);
    box?.remove();
    box = over = null;
  };
  const show = (link: HTMLElement) => {
    const [, id, hash] = /^\/p\/(\w+)(?:#(.*))?$/.exec(link.dataset.href ?? "") ?? [];
    if (!id || !link.isConnected) return;
    const page = [...view.state.facet(editorEnv).pages()].find((p) => p.id === id);
    box = document.createElement("div");
    box.className = "link-preview";
    box.setAttribute("role", "tooltip");
    const line = (cls: string, text: string) => {
      const d = document.createElement("div");
      d.className = cls;
      d.textContent = text;
      box!.append(d);
      return d;
    };
    if (!page) line("link-preview-empty", "このページは見つかりません。削除されたかもしれません");
    else {
      if (page.folder) line("link-preview-folder", page.folder);
      line("link-preview-title", page.title || "無題");
      let heading = hash ?? "";
      try {
        heading = decodeURIComponent(heading);
      } catch {
        /* そのまま */
      }
      const text = excerpt(page.body, heading);
      const body = line("link-preview-body", text || "まだ何も書かれていません");
      // markdownToHtml は本文の文字をすべてエスケープするので、書かれたタグは動かない
      const html = text && markdownToHtml(text, location.origin);
      if (html) body.innerHTML = html;
    }
    document.body.append(box);
    const r = link.getClientRects()[0] ?? link.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const below = r.bottom + 6 + b.height <= innerHeight || r.top < b.height + 12;
    box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - b.width - 8))}px`;
    box.style.top = `${below ? r.bottom + 6 : r.top - b.height - 6}px`;
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    const link = (e.target as Element).closest<HTMLElement>('.cm-link[data-href^="/p/"]');
    if (link === over) return;
    hide();
    over = link;
    if (link) timer = window.setTimeout(() => show(link), WAIT);
  };
  view.dom.addEventListener("pointerover", move);
  view.dom.addEventListener("pointerleave", hide);
  for (const e of ["scroll", "keydown", "pointerdown"]) addEventListener(e, hide, true);
  return {
    destroy() {
      hide();
      view.dom.removeEventListener("pointerover", move);
      view.dom.removeEventListener("pointerleave", hide);
      for (const e of ["scroll", "keydown", "pointerdown"]) removeEventListener(e, hide, true);
    },
  };
});
