import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "../../kit/icons";
import { pageUrl } from "../../kit/router";
import type { Heading } from "../../note/headings";

/** 目次。今読んでいる所に印を付け、ドラッグで節を中身ごと動かせる */
export function Toc(props: {
  id: string;
  headings: Heading[];
  open: boolean;
  copied: string | null;
  /** 画面の上の方に見えている行 */
  topLine: () => number;
  onGo: (heading: string) => void;
  onCopy: (key: string, heading: string) => void;
  /** line の見出しの節を、before 行目の前へ */
  onMove: (line: number, before: number) => void;
}) {
  const { headings } = props;
  const nav = useRef<HTMLElement>(null);
  const [here, setHere] = useState(-1);
  const [drag, setDrag] = useState<number | null>(null);
  /** 落とす所。何番目の見出しの前か（見出しの数なら一番下） */
  const [drop, setDrop] = useState<number | null>(null);

  const look = useRef(() => {});
  look.current = () => {
    const line = props.topLine();
    setHere(headings.filter((h) => h.line <= line).length - 1);
  };
  useEffect(() => {
    let frame = 0;
    const later = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        look.current();
      });
    };
    later();
    addEventListener("scroll", later, { passive: true });
    addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", later);
      removeEventListener("resize", later);
    };
  }, [props.id, headings]);
  // 目次が長くて送れる時は、印の付いた所を見える所へ（画面は動かさない）
  useEffect(() => {
    const [box, item] = [nav.current, nav.current?.querySelector<HTMLElement>("[aria-current]")];
    if (!box || !item || box.scrollHeight <= box.clientHeight) return;
    const [b, r] = [box.getBoundingClientRect(), item.getBoundingClientRect()];
    if (r.top < b.top) box.scrollTop -= b.top - r.top + 40;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 40;
  }, [here, props.open]);

  const end = () => {
    setDrag(null);
    setDrop(null);
  };
  const lineAt = (i: number) => headings[i]?.line ?? Number.MAX_SAFE_INTEGER;

  return (
    <nav
      id="page-toc"
      ref={nav}
      class={"toc" + (props.open ? " is-open" : "")}
      aria-label="目次"
      onDragOver={(e) => {
        if (drag === null) return;
        e.preventDefault();
        const row = (e.target as Element).closest<HTMLElement>(".toc-item");
        if (!row) return;
        const r = row.getBoundingClientRect();
        setDrop(Number(row.dataset.i) + (e.clientY > r.top + r.height / 2 ? 1 : 0));
      }}
      onDrop={(e) => {
        if (drag === null) return;
        e.preventDefault();
        e.stopPropagation();
        if (drop !== null) props.onMove(lineAt(drag), lineAt(drop));
        end();
      }}
    >
      <div class="toc-head">目次</div>
      {headings.map((h, i) => (
        <div
          key={i}
          data-i={i}
          class={`toc-item lv${h.level}${drag === i ? " is-dragging" : ""}${drag !== null && drop === i ? " is-drop-before" : ""}${drag !== null && drop === headings.length && i === headings.length - 1 ? " is-drop-after" : ""}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer?.setData("text/plain", h.text);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
            setDrag(i);
          }}
          onDragEnd={end}
        >
          <a
            href={pageUrl(props.id, h.text)}
            draggable={false}
            aria-current={here === i ? "location" : undefined}
            title={`${h.text}\nドラッグで、中身ごと動かせます`}
            onClick={(e) => {
              e.preventDefault();
              props.onGo(h.text);
            }}
          >
            {h.text}
          </a>
          <button class={"toc-copy" + (props.copied === `h${i}` ? " did" : "")} title="この見出しへのリンクをコピー（Teams やメールに貼るとこの位置で開きます）" onClick={() => props.onCopy(`h${i}`, h.text)}>
            <Icon name={props.copied === `h${i}` ? "done" : "link"} size={14} />
          </button>
        </div>
      ))}
    </nav>
  );
}
