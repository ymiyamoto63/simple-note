import { EditorView } from "@codemirror/view";
import { panelsFor } from "../domain/panels";
import { sectionAt } from "../../../note/takeOut";
import { envOf } from "../../../editor/env";
import { copyText } from "../../../kit/clipboard";
import { toast } from "../../../kit/toast";
import { isMac } from "../../../kit/util";

/** ブラウザ標準のメニューの代わり。貼り付けは、Ctrl+V と同じ処理（表や書式の変換・画像の添付）に渡す */
async function pasteInto(view: EditorView) {
  view.focus();
  const dt = new DataTransfer();
  try {
    for (const item of await navigator.clipboard.read())
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (type.startsWith("text/")) dt.setData(type, await blob.text());
        else if (type.startsWith("image/")) dt.items.add(new File([blob], `image.${type.slice(6)}`, { type }));
      }
  } catch {
    // http で開いている時や、クリップボードを読む許可が無い時
    toast(`ここからは貼り付けられませんでした。${isMac ? "⌘V" : "Ctrl+V"} で貼り付けてください`);
    return;
  }
  if (dt.types.length && view.dom.isConnected) view.contentDOM.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
}

async function copyFrom(view: EditorView, cut: boolean) {
  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  // Ctrl+C と同じ道を通し、書式も一緒に入れる
  view.focus();
  try {
    if (document.execCommand(cut ? "cut" : "copy")) return;
  } catch {
    /* 下の方法で試す */
  }
  if (!(await copyText(text))) return toast("コピーできませんでした");
  view.focus();
  // 待っている間に本文が変わっていたら消さない
  if (cut && view.state.sliceDoc(from, to) === text) view.dispatch({ changes: { from, to }, userEvent: "delete.cut", scrollIntoView: true });
}

/**
 * エディタの右クリックで出すメニュー。上に切り取り・コピー・貼り付け、下に Copilot。Shift+右クリックはブラウザ標準のメニュー。
 * 選択していればその部分、していなければページ全体をプロンプトに差し込む。
 */

let current: { el: HTMLElement; close: () => void } | null = null;

function closeMenu() {
  current?.close();
}

function showMenu(view: EditorView, x: number, y: number) {
  closeMenu();
  const env = envOf(view.state);
  const sel = view.state.selection.main;
  const selection = sel.empty ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to);
  const title = env.title();
  const prompts = env.copilot.prompts();

  const el = document.createElement("div");
  el.className = "menu ctx-menu";
  el.setAttribute("role", "menu");
  const edit = document.createElement("div");
  edit.className = "ctx-edit";
  el.append(edit, document.createElement("hr"));
  const head = document.createElement("div");
  head.className = "ctx-head";
  head.textContent = sel.empty ? "Copilot（ページ全体）" : "Copilot（選択した部分）";
  el.appendChild(head);

  const items: HTMLButtonElement[] = [];
  const add = (label: string, run: () => void, cls = "", to: HTMLElement = el) => {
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
    to.appendChild(b);
    if (cls === "is-off") b.disabled = true;
    else items.push(b);
  };
  const off = sel.empty ? "is-off" : "";
  add("切り取り", () => void copyFrom(view, true), off, edit);
  add("コピー", () => void copyFrom(view, false), off, edit);
  add("貼り付け", () => void pasteInto(view), "", edit);
  const at = sel.empty ? (view.posAtCoords({ x, y }) ?? sel.head) : sel.from;
  if (!sel.empty || sectionAt(view.state.doc.toString(), at)) {
    const split = document.createElement("div");
    el.insertBefore(split, edit.nextSibling);
    add(sel.empty ? "この節を新しいページにする" : "選んだ所を新しいページにする", () => env.takeOut(at, sel.empty ? at : sel.to), "", split);
  }
  for (const p of prompts) add(p.label, () => env.copilot.send(p, { selection, title }));
  const sep = document.createElement("hr");
  el.appendChild(sep);
  for (const p of panelsFor(view.state.doc.toString())) add(`${p.label}…`, () => env.copilot.start(p.kind));
  el.appendChild(document.createElement("hr"));
  add("Copilot を開く", () => env.copilot.open(), "ctx-sub");
  add("メニューを編集…", () => env.copilot.editPrompts(), "ctx-sub");

  document.body.appendChild(el);
  // 画面からはみ出さない位置に
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
  el.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";

  let idx = -1;
  const focusAt = (i: number) => {
    idx = (i + items.length) % items.length;
    items[idx]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
      view.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      focusAt(idx + 1);
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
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

