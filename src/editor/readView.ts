import type { EditorEnv } from "./env";
import { OWN_HTML } from "./ownHtml";
import { EMBED_LABEL, readEmbed, sectionOf } from "../note/section";
import { getTheme } from "../kit/theme";
import { markdownToHtml } from "./copyHtml";
import { drawMermaid } from "../features/diagrams/editor/mermaid";
import { isAttachment } from "./widgets";

export type ReadEnv = Pick<EditorEnv, "pages" | "fileUrl" | "navigate">;

const IMAGE = /^(?:https?:|blob:|data:image\/|\/)/i;

/**
 * Markdown を、読むだけの形で描く（差し込みと発表表示）。本文の文字は markdownToHtml がすべてエスケープするので、書かれたタグは動かない。
 * embeds なら、中の差し込みも1段だけ描く（互いに差し込んだページで止まらなくならないように）。done は絵や図で高さが変わった時
 */
export function renderRead(text: string, env: ReadEnv, opts: { embeds?: boolean; done?: () => void } = {}): HTMLElement {
  const el = document.createElement("div");
  el.className = "read-view";
  el.innerHTML = markdownToHtml(text, location.origin, true) ?? "";
  el.firstElementChild?.removeAttribute(OWN_HTML);
  for (const img of el.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    img.onload = () => opts.done?.();
    if (isAttachment(src)) {
      img.removeAttribute("src");
      void env.fileUrl(src.replace(/^\.\//, "")).then((u) => (img.src = u), () => {});
    } else if (!IMAGE.test(src)) img.removeAttribute("src");
  }
  // チェックの行は、☐ と点が並ばないようにする
  for (const li of el.querySelectorAll("li")) if (/^[☐☑]/.test(li.textContent ?? "")) li.classList.add("is-task");
  for (const pre of el.querySelectorAll<HTMLElement>('pre[data-lang="mermaid"]')) {
    const box = document.createElement("div");
    box.className = "read-diagram";
    void drawMermaid(getTheme(), pre.textContent ?? "").then(
      (svg) => {
        box.innerHTML = svg;
        pre.replaceWith(box);
        opts.done?.();
      },
      () => {}, // 描けなければ、書いたままの文字を見せる
    );
  }
  for (const a of el.querySelectorAll("a")) {
    const url = new URL(a.href);
    const inside = url.origin === location.origin && url.pathname.startsWith("/p/");
    const embed = inside && a.textContent?.startsWith(EMBED_LABEL) && a.parentElement?.tagName === "P" && a.parentElement.childNodes.length === 1 ? readEmbed(`[${a.textContent}](${url.pathname}${url.hash})`) : null;
    if (embed && opts.embeds) {
      a.parentElement?.replaceWith(embedBox(embed, env, opts.done));
      continue;
    }
    if (inside) {
      a.onclick = (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        env.navigate(url.pathname + url.hash);
      };
    } else {
      a.target = "_blank";
      a.rel = "noopener";
    }
  }
  return el;
}

/** 差し込みの枠。上に元のページの名前を出し、押すと元のページを開く */
export function embedBox(e: { id: string; heading: string; label: string }, env: ReadEnv, done?: () => void): HTMLElement {
  const box = document.createElement("div");
  box.className = "embed";
  const page = [...env.pages()].find((p) => p.id === e.id);
  const head = document.createElement("a");
  head.className = "embed-head";
  head.textContent = [page ? page.title || "無題" : e.label, e.heading].filter(Boolean).join(" › ");
  const path = `/p/${encodeURIComponent(e.id)}${e.heading ? `#${encodeURIComponent(e.heading)}` : ""}`;
  head.href = path;
  head.title = "元のページを開く";
  head.onclick = (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    ev.preventDefault();
    env.navigate(path);
  };
  box.append(head);
  const text = page && sectionOf(page.body, e.heading);
  if (text) box.append(renderRead(text, env, { done }));
  else {
    const note = document.createElement("p");
    note.className = "embed-empty";
    note.textContent = !page ? "元のページが見つかりません。削除されたかもしれません" : text === null ? `見出し「${e.heading}」が元のページにありません` : "まだ何も書かれていません";
    box.append(note);
  }
  return box;
}
