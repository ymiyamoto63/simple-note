import { EditorView } from "@codemirror/view";
import { editorEnv } from "./env";
import { openCopilot, sendToCopilot } from "../lib/copilot";

/**
 * エディタの右クリックで出す Copilot メニュー。Shift+右クリックはブラウザ標準のメニュー。
 * 選択していればその部分、していなければページ全体をプロンプトに差し込む。
 */

let current: { el: HTMLElement; close: () => void } | null = null;

function closeMenu() {
  current?.close();
}

function showMenu(view: EditorView, x: number, y: number) {
  closeMenu();
  const env = view.state.facet(editorEnv);
  const sel = view.state.selection.main;
  const selection = sel.empty ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to);
  const title = env.title();
  const prompts = env.copilot.prompts();
  const url = env.copilot.url();

  const el = document.createElement("div");
  el.className = "menu ctx-menu";
  el.setAttribute("role", "menu");
  const head = document.createElement("div");
  head.className = "ctx-head";
  head.textContent = sel.empty ? "Copilot（ページ全体）" : "Copilot（選択した部分）";
  el.appendChild(head);

  const items: HTMLButtonElement[] = [];
  const add = (label: string, run: () => void, cls = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.setAttribute("role", "menuitem");
    if (cls) b.className = cls;
    // mousedown で既定動作を止めてエディタの選択を保つ。実行は click（ポップアップを開くので利用者の操作の中で）
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => {
      closeMenu();
      run();
    });
    el.appendChild(b);
    items.push(b);
  };
  for (const p of prompts) add(p.label, () => void sendToCopilot(p, { selection, title }, url));
  const sep = document.createElement("hr");
  el.appendChild(sep);
  add("Copilot を開く", () => openCopilot(url), "ctx-sub");
  add("メニューを編集…", () => env.copilot.editPrompts(), "ctx-sub");

  document.body.appendChild(el);
  // 画面からはみ出さない位置に
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
  el.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";

  let idx = -1;
  const focusAt = (i: number) => {
    idx = (i + items.length) % items.length;
    items[idx].focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
      view.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusAt(idx + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusAt(idx - 1);
    }
  };
  const onDown = (e: MouseEvent) => {
    if (!el.contains(e.target as Node)) closeMenu();
  };
  const onScroll = () => closeMenu();
  addEventListener("keydown", onKey, true);
  addEventListener("mousedown", onDown, true);
  addEventListener("scroll", onScroll, true);
  addEventListener("blur", onScroll);
  current = {
    el,
    close: () => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("mousedown", onDown, true);
      removeEventListener("scroll", onScroll, true);
      removeEventListener("blur", onScroll);
      el.remove();
      current = null;
    },
  };
  // キーボード（メニューキー・Shift+F10）で開いた時は先頭の項目にフォーカス
  return { focusFirst: () => focusAt(0) };
}

// スマホの長押しも contextmenu になる。そちらは文字選択を邪魔しないよう標準の動きに任せる
let lastPointer = "mouse";
addEventListener("pointerdown", (e) => (lastPointer = e.pointerType), true);

export const copilotMenu = [
  EditorView.domEventHandlers({
    contextmenu(e, view) {
      if (e.shiftKey || lastPointer === "touch") return false; // Shift+右クリックはブラウザ標準のメニュー（コピー・スペルチェック等）
      e.preventDefault();
      const byKeyboard = e.button !== 2 || (e.clientX === 0 && e.clientY === 0);
      let x = e.clientX;
      let y = e.clientY;
      if (byKeyboard) {
        const c = view.coordsAtPos(view.state.selection.main.head);
        if (c) {
          x = c.left;
          y = c.bottom + 4;
        }
      }
      const m = showMenu(view, x, y);
      if (byKeyboard) m.focusFirst();
      return true;
    },
  }),
  EditorView.updateListener.of((u) => {
    if (u.docChanged && current) closeMenu();
  }),
];

export { closeMenu as closeCopilotMenu };
