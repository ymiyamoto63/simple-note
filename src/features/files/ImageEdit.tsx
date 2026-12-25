import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { confirmRemove, isAsking } from "../../kit/confirmRemove";
import { errorText } from "../../kit/errorText";
import { removeFile, state } from "../../store";
import { uploadFile } from "./upload";
import { Icon } from "../../kit/icons";
import { toast } from "../../kit/toast";

/** 書き込める画像か。別のサーバーの画像は読み出せず、GIF は動きが、SVG は拡大した時のきれいさが失われるので対象にしない */
export const canDraw = (src: string) => /^\/f\/[0-9a-f]{32}\.(?:png|jpe?g|webp|bmp)$/i.test(src) || /^data:image\/(?:png|jpeg|webp|bmp)[;,]/i.test(src);

type Tool = "arrow" | "box" | "fill";
type Shape = { tool: Tool; x1: number; y1: number; x2: number; y2: number };
const TOOLS: [Tool, string, string][] = [
  ["arrow", "矢印", "ドラッグした先を指す矢印"],
  ["box", "枠", "囲んだ所に枠を付ける"],
  ["fill", "塗りつぶし", "見せたくない所を黒く塗る"],
];
const RED = "#e5322d";

function draw(c: CanvasRenderingContext2D, img: HTMLImageElement, shapes: Shape[]) {
  const { width: w, height: h } = c.canvas;
  c.clearRect(0, 0, w, h);
  c.drawImage(img, 0, 0, w, h);
  const line = Math.max(3, Math.round(Math.max(w, h) / 280));
  c.lineCap = c.lineJoin = "round";
  for (const s of shapes) {
    const box = [Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1)] as const;
    if (s.tool === "fill") {
      c.fillStyle = "#111";
      c.fillRect(...box);
      continue;
    }
    // 赤い画面の上でも見えるよう、白で縁取る
    const path = new Path2D();
    if (s.tool === "box") path.rect(...box);
    else {
      const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
      const head = Math.min(line * 5, Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * 0.6);
      path.moveTo(s.x1, s.y1);
      path.lineTo(s.x2, s.y2);
      for (const d of [-0.5, 0.5]) {
        path.moveTo(s.x2, s.y2);
        path.lineTo(s.x2 - head * Math.cos(a + d), s.y2 - head * Math.sin(a + d));
      }
    }
    for (const [color, width] of [["#fff", line * 1.9], [RED, line]] as const) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke(path);
    }
  }
}

/** 画像への書き込み。元の画像は変えず、書き込んだ物を新しい添付として保存して、本文の URL を差し替える */
export function ImageEdit({ url, alt, src, pageId, onClose, onSave }: { url: string; alt: string; src: string; pageId: string; onClose: () => void; onSave: (url: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const [tool, setTool] = useState<Tool>("arrow");
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [now, setNow] = useState<Shape | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [purge, setPurge] = useState(false);

  useEffect(() => {
    const i = new Image();
    i.onload = () => {
      const c = canvas.current;
      if (!c) return;
      c.width = i.naturalWidth;
      c.height = i.naturalHeight;
      img.current = i;
      setReady(true);
    };
    i.onerror = () => (toast("画像を読み込めませんでした"), onClose());
    i.src = url;
  }, []);
  useEffect(() => {
    const c = canvas.current?.getContext("2d");
    if (c && img.current) draw(c, img.current, now ? [...shapes, now] : shapes);
  }, [ready, shapes, now]);

  const undo = () => setShapes((s) => s.slice(0, -1));
  const close = async () => {
    if (busy) return;
    if (shapes.length && !(await confirmRemove({ title: "書き込みを捨てて閉じますか？", final: "書き込んだ物は保存されません。", ok: "捨てて閉じる", cancel: "書き込みに戻る" }))) return;
    onClose();
  };
  // 描いた直後の Esc でも書き込みを見落とさないよう、表示と同時に付け直す
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isAsking()) return;
      if (e.key === "Escape") {
        // 止めないと、同じ Esc で、開いたばかりの確認までブラウザが閉じる
        e.preventDefault();
        void close();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !busy) {
        e.preventDefault();
        e.stopPropagation();
        undo();
      }
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  });

  /** 押した所の、画像の中での位置 */
  const at = (e: PointerEvent) => {
    const c = canvas.current;
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height, scale: c.width / r.width };
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || !ready || busy) return;
    e.preventDefault();
    const p = at(e);
    if (!p) return;
    canvas.current?.setPointerCapture(e.pointerId);
    setNow({ tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y });
  };
  const move = (e: PointerEvent) => {
    const p = at(e);
    if (!now || !p) return;
    setNow({ ...now, x2: p.x, y2: p.y });
  };
  const up = (e: PointerEvent) => {
    const p = at(e);
    if (!now || !p) return;
    const s = { ...now, x2: p.x, y2: p.y };
    // 押しただけの点は残さない
    if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 6 * p.scale) setShapes([...shapes, s]);
    setNow(null);
  };

  const filled = shapes.some((s) => s.tool === "fill");
  const file = /^\/f\/(.+)$/.exec(src)?.[1];
  const others = file ? [...state.pages.values()].filter((p) => p.id !== pageId && p.body.includes(src)).length : 0;
  const save = async () => {
    setBusy(true);
    try {
      const blob = await new Promise<Blob | null>((r) => (canvas.current ? canvas.current.toBlob(r, "image/png") : r(null)));
      if (!blob) throw new Error("画像を作れませんでした");
      const saved = await uploadFile(new File([blob], `${alt.replace(/\.[^.]+$/, "") || "image"}.png`, { type: "image/png" }));
      onSave(saved.url);
      onClose();
      if (filled && purge && file && saved.url !== src) {
        await removeFile(pageId, file).then(
          () => toast("書き込みを保存し、元の画像を完全に消しました"),
          (e) => toast(`書き込みは保存しましたが、元の画像を消せませんでした。${errorText(e)}`, undefined, 8000),
        );
      } else toast("書き込みを保存しました");
    } catch (e) {
      setBusy(false);
      toast(`保存できませんでした。${errorText(e)}`);
    }
  };

  return (
    <div class="image-view image-edit" role="dialog" aria-label="画像に書き込む">
      <div class="image-edit-bar">
        <div class="seg" role="group" aria-label="書き込む物">
          {TOOLS.map(([t, label, help]) => (
            <button key={t} class={tool === t ? "is-on" : ""} aria-pressed={tool === t} title={help} onClick={() => setTool(t)}>
              {label}
            </button>
          ))}
        </div>
        <button class="ghost small" disabled={!shapes.length || busy} onClick={undo}>
          1つ戻す
        </button>
        {filled && file && (
          <label title="消さない場合、元の画像は履歴やサーバーに残り、URL を知っている人は開けます">
            <input type="checkbox" checked={purge} onChange={(e) => setPurge(e.currentTarget.checked)} />
            元の画像をサーバーから完全に消す{others > 0 && `（ほかの${others}ページでも開けなくなります）`}
          </label>
        )}
        <span class="spacer" />
        <button class="primary" disabled={!shapes.length || busy} onClick={() => void save()}>
          {busy ? "保存しています…" : "保存"}
        </button>
        <button class="icon" title="閉じる（Esc）" aria-label="閉じる" onClick={() => void close()}>
          <Icon name="close" />
        </button>
      </div>
      <div class="image-edit-area">
        <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setNow(null)} />
      </div>
    </div>
  );
}
