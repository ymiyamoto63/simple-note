import { isolateHistory } from "@codemirror/commands";
import { Annotation, Compartment, Transaction } from "@codemirror/state";
import { type BlockInfo, EditorView, type ViewUpdate } from "@codemirror/view";
import { hideRaw } from "./toggles";

/**
 * 左右に並べた2つのエディタをつなぐ。main は整えて見せる側（画面ごとスクロールする）、raw は記号のままの側（枠の中でスクロールする）。
 * 変更と選択範囲をそのまま相手に渡すので、本文はいつも同じで、位置（何文字目か）も同じ所を指す。
 */

/** 相手に変更を渡す部品の置き場所。並べている間だけ入る */
export const partner = new Compartment();
/** 相手から渡された変更の印（送り返さない） */
const synced = Annotation.define<boolean>();

function send(u: ViewUpdate, to: EditorView) {
  for (const tr of u.transactions) {
    if (tr.annotation(synced) || !(tr.docChanged || tr.selection)) continue;
    // 取り消しの1回分のまとまり方が、直接書いた時と同じになるように引き継ぐ
    const keep = <T>(type: { of(value: T): Annotation<T> }, value: T | undefined) => (value === undefined ? [] : [type.of(value)]);
    to.dispatch({
      changes: tr.changes,
      selection: tr.selection,
      // 触っていない側は、カーソルのある表や図も描いたまま見せる
      effects: hideRaw.of(null),
      annotations: [
        synced.of(true),
        // 選択だけの時に付けると、CodeMirror がクリックとみなして相手側へフォーカスを移してしまう
        ...keep(Transaction.userEvent, tr.docChanged ? tr.annotation(Transaction.userEvent) : undefined),
        ...keep(Transaction.remote, tr.annotation(Transaction.remote)),
        ...keep(Transaction.addToHistory, tr.annotation(Transaction.addToHistory)),
        ...keep(isolateHistory, tr.annotation(isolateHistory)),
      ],
    });
  }
}

/** つないで、同じ所が横に並ぶようにスクロールも合わせる。戻り値を呼ぶと離れる */
export function pair(main: EditorView, raw: EditorView): () => void {
  let closed = false;
  /** 最後に触った側。こちらのスクロールにだけ、もう一方が付いていく（互いに動かし合わないように） */
  let lead = main;

  // 表や図は、整えた側では1つの塊になる。塊ごとに、どこまで進んだかの割合で位置を写す
  const spanInRaw = (b: BlockInfo) => {
    const top = raw.lineBlockAt(b.from).top;
    return { top, height: raw.lineBlockAt(b.to).bottom - top };
  };
  const project = (y: number, from: { top: number; height: number }, to: { top: number; height: number }) =>
    to.top + to.height * (from.height > 0 ? Math.min(1, Math.max(0, (y - from.top) / from.height)) : 0);
  const toRaw = (y: number) => {
    const b = main.lineBlockAtHeight(y);
    return project(y, b, spanInRaw(b));
  };
  const toMain = (y: number) => {
    const b = main.lineBlockAt(raw.lineBlockAtHeight(y).from);
    return project(y, spanInRaw(b), b);
  };

  const paneTop = () => raw.scrollDOM.getBoundingClientRect().top;
  const alignRaw = () => {
    if (closed) return;
    const y = paneTop() - main.documentTop;
    if (y <= 0) raw.scrollDOM.scrollTop = 0;
    else raw.scrollDOM.scrollTop += raw.documentTop + toRaw(y) - paneTop();
  };
  const alignMain = () => {
    const y = paneTop() - raw.documentTop;
    // 一番上では、題名が見えている位置まで戻っていればそのままにする
    const by = main.documentTop + (y > 0 ? toMain(y) : 0) - paneTop();
    if (y > 0 || by < 0) window.scrollBy(0, by);
  };
  /** 書いている所が整えた側で画面の外なら、カーソルと同じ高さに出す */
  const showWritten = () => {
    if (closed || lead !== raw) return;
    const { head } = raw.state.selection.main;
    const caret = raw.coordsAtPos(head);
    if (!caret) return;
    const y = main.documentTop + toMain(raw.lineBlockAt(head).top);
    if (y < paneTop() || y > innerHeight - 48) window.scrollBy(0, y - caret.top);
  };

  const touch = (e: Event) => {
    lead = e.target instanceof Node && raw.dom.contains(e.target) ? raw : main;
  };
  const onWindow = () => lead === main && alignRaw();
  const onPane = () => lead === raw && alignMain();
  const touches = ["pointerdown", "wheel", "keydown", "focusin"] as const;
  for (const name of touches) addEventListener(name, touch, { capture: true, passive: true });
  addEventListener("scroll", onWindow, { passive: true });
  raw.scrollDOM.addEventListener("scroll", onPane, { passive: true });

  main.dispatch({ effects: [partner.reconfigure(EditorView.updateListener.of((u) => send(u, raw))), hideRaw.of(null)] });
  raw.dispatch({
    effects: partner.reconfigure(
      EditorView.updateListener.of((u) => {
        send(u, main);
        if (u.docChanged) requestAnimationFrame(showWritten);
      }),
    ),
  });
  requestAnimationFrame(alignRaw);

  return () => {
    closed = true;
    for (const name of touches) removeEventListener(name, touch, { capture: true });
    removeEventListener("scroll", onWindow);
    // ページを閉じる時は、先に main が片付いていることがある
    if (main.dom.isConnected) main.dispatch({ effects: partner.reconfigure([]) });
  };
}
