import { Icon } from "../../kit/icons";
import { useCloseKey } from "../../kit/useCloseKey";

/** 添付の PDF を、ページを離れずに開く。中身の表示はブラウザ標準の PDF ビューアに任せる */
export function PdfView({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const close = useCloseKey(onClose);
  return (
    <div class="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="drawer pdf-view" role="dialog" aria-label={name}>
        <div class="drawer-head">
          <h3>{name}</h3>
          <a href={`${url}?view=1`} target="_blank" rel="noopener">
            別のタブで開く
          </a>
          <a href={url} download={name}>
            ダウンロード
          </a>
          <button ref={close} class="icon" title="閉じる（Esc）" aria-label="閉じる" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <iframe src={`${url}?view=1`} title={name} />
      </div>
    </div>
  );
}
