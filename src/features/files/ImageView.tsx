import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "../../kit/icons";

/** 画像を画面いっぱいに出す。もう一度クリックすると原寸（はみ出す分はスクロール） */
export function ImageView({ url, alt, onClose, onEdit }: { url: string; alt: string; onClose: () => void; /** 書き込みのできる画像だけに渡す */ onEdit?: () => void }) {
  const [actual, setActual] = useState(false);
  const [big, setBig] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  /** 画面に収めるために縮めているか（縮めていなければ原寸の切り替えは要らない） */
  const measure = (img: HTMLImageElement) => setBig(img.naturalWidth > img.clientWidth + 1);
  return (
    <div class={"image-view" + (actual ? " is-actual" : "") + (big ? " is-big" : "")} role="dialog" aria-label={alt || "画像"} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <img referrerpolicy="no-referrer" src={url} alt={alt} onLoad={(e) => measure(e.currentTarget)} onClick={() => (big ? setActual(!actual) : onClose())} />
      <div class="image-view-bar">
        {onEdit && (
          <button class="icon" title="矢印や枠を書き込む・見せたくない所を塗りつぶす" aria-label="画像に書き込む" onClick={onEdit}>
            <Icon name="pencil" />
          </button>
        )}
        <a class="icon" href={url} target="_blank" rel="noopener" title="別のタブで開く" aria-label="別のタブで開く">
          <Icon name="open" />
        </a>
        <button ref={close} class="icon" title="閉じる（Esc）" aria-label="閉じる" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
    </div>
  );
}
