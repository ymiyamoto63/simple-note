import { ViewPlugin } from "@codemirror/view";
import { readOkf } from "../../shared/okf";
import { fenceScanner } from "../../shared/fence";
import { findHeading } from "../note/headings";
import { isBlankNote } from "../note/newNote";
import { markdownToHtml } from "./copyHtml";
import { envOf } from "./env";
import { closeLinkEdit, editLink, linkAt, putNear, replaceLink } from "./linkEdit";
import { copyText } from "../kit/clipboard";
import { pageUrl } from "../kit/router";
import { toast } from "../kit/toast";

/** リンクにマウスを載せると、行き先（ページなら冒頭、見出しへのリンクならその節）と、直す・外すなどのボタンを小窓で見せる */

const WAIT = 350;
/** 外の URL は中身を見せられないので、通り過ぎるだけでは出ないよう長めに待つ */
const WAIT_URL = 600;
const LINES = 14;

/** 小窓に出す部分。作成日時の行とメタデータは飛ばし、コードブロックの途中で切れたら閉じる */
function excerpt(body: string, heading = ""): string {
  const at = heading ? findHeading(body, heading) : null;
  let lines = (at ? body.split("\n").slice(at.line - 1) : body.slice(readOkf(body)?.end ?? 0).split("\n")).map((l) => (l.length > 300 ? l.slice(0, 300) + "…" : l));
  if (!at && lines[0]?.trim() && isBlankNote(lines[0])) lines = lines.slice(1);
  while (lines[0]?.trim() === "") lines.shift();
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

const decodeSafe = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const placeOf = (link: HTMLElement) => link.getClientRects()[0] ?? link.getBoundingClientRect();

export const linkPreview = ViewPlugin.define((view) => {
  let timer = 0;
  let leaving = 0;
  let box: HTMLElement | null = null;
  let over: Element | null = null;
  const hide = () => {
    clearTimeout(timer);
    clearTimeout(leaving);
    box?.remove();
    box = over = null;
  };
  /** 小窓のボタンへ移る間は消さない */
  const leave = () => {
    clearTimeout(timer);
    clearTimeout(leaving);
    leaving = window.setTimeout(hide, 200);
  };

  /** 下に並べる操作。表の中のリンクはセルごと直すので、コピーだけ */
  const actions = (link: HTMLElement, href: string, id = "", heading = "") => {
    const row = document.createElement("div");
    row.className = "link-preview-row";
    const button = (text: string, title: string, run: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.title = title;
      b.onmousedown = (e) => e.preventDefault(); // 本文のカーソルを保つ
      b.onclick = run;
      row.append(b);
    };
    const spot = link.closest(".cm-table-wrap") ? null : linkAt(view.state, view.posAtDOM(link));
    if (spot) {
      button("直す", "表示名や行き先を直す", () => {
        const at = placeOf(link);
        hide();
        editLink(view, spot, at);
      });
      if (!spot.bare)
        button("リンクを外す", "文字だけを残す", () => {
          hide();
          replaceLink(view, spot, spot.label);
        });
    }
    button("URLをコピー", "リンクの行き先をコピー", () => {
      hide();
      const url = id ? pageUrl(id, heading) : href.startsWith("/") ? location.origin + href : href;
      void copyText(url).then((ok) => toast(ok ? "コピーしました" : "コピーできませんでした"));
    });
    return row;
  };

  const show = (link: HTMLElement) => {
    const href = link.dataset.href ?? "";
    if (!href || !link.isConnected) return;
    const [, id, hash = ""] = /^\/p\/([\w-]+)(?:#(.*))?$/.exec(href) ?? [];
    const heading = decodeSafe(hash);
    const page = id ? [...envOf(view.state).pages()].find((p) => p.id === id) : undefined;
    const tip = document.createElement("div");
    box = tip;
    tip.className = "link-preview";
    tip.setAttribute("role", "tooltip");
    const line = (cls: string, text: string) => {
      const d = document.createElement("div");
      d.className = cls;
      d.textContent = text;
      tip.append(d);
      return d;
    };
    if (!id) {
      if (!href.startsWith("/f/")) line("link-preview-url", href);
    } else if (!page) line("link-preview-empty", "このページは見つかりません。削除されたかもしれません");
    else {
      if (page.folder) line("link-preview-folder", page.folder);
      line("link-preview-title", page.title || "無題");
      const text = excerpt(page.body, heading);
      const body = line("link-preview-body", text || "まだ何も書かれていません");
      // markdownToHtml は本文の文字をすべてエスケープするので、書かれたタグは動かない
      const html = text && markdownToHtml(text, location.origin);
      if (html) body.innerHTML = html;
      body.querySelectorAll("a").forEach((a) => a.removeAttribute("href")); // 小窓の中の抜粋は、読むだけ
    }
    tip.append(actions(link, href, id, heading));
    tip.onpointerenter = () => clearTimeout(leaving);
    tip.onpointerleave = leave;
    document.body.append(tip);
    putNear(tip, placeOf(link));
  };

  const move = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    const link = (e.target as Element).closest<HTMLElement>('.cm-link:not([data-href^="^"])');
    if (!link) {
      if (over) leave();
      return;
    }
    if (link === over && box) return clearTimeout(leaving);
    hide();
    over = link;
    timer = window.setTimeout(() => show(link), link.dataset.href?.startsWith("/p/") ? WAIT : WAIT_URL);
  };
  const away = (e: Event) => {
    if (!(e.target instanceof Node && box?.contains(e.target))) hide();
  };
  const outside = ["scroll", "keydown", "pointerdown"];
  view.dom.addEventListener("pointerover", move);
  view.dom.addEventListener("pointerleave", leave);
  for (const e of outside) addEventListener(e, away, true);
  return {
    destroy() {
      hide();
      closeLinkEdit();
      view.dom.removeEventListener("pointerover", move);
      view.dom.removeEventListener("pointerleave", leave);
      for (const e of outside) removeEventListener(e, away, true);
    },
  };
});
