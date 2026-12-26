import { createPortal } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { DEFAULT_TYPE, OKF_STATUS, OKF_TYPES, okfText, readOkf, setOkf } from "../../../shared/okf";
import { isImeKey } from "../../kit/ime";

/** ページの種類・状態・説明などを入れる小窓。書く先は、本文の先頭の --- の中（OKF）。保存するまで本文は変えない */
export function PageInfo({ body, onSave, onSource, onClose }: { body: string; onSave: (rewrite: (body: string) => string) => void; onSource: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => dialog.current?.showModal(), []);
  const okf = readOkf(body);
  const [v, setV] = useState(() => {
    const at = (key: string) => okfText(okf, key);
    return { type: at("type"), status: at("status"), description: at("description"), resource: at("resource"), superseded_by: at("superseded_by") };
  });
  const set = (key: keyof typeof v) => (e: { currentTarget: { value: string } }) => setV({ ...v, [key]: e.currentTarget.value });
  const known = OKF_STATUS.some(([k]) => k === v.status);
  /** 変換の確定の Enter で保存しない */
  const field = { onKeyDown: (e: KeyboardEvent) => isImeKey(e) && e.key === "Enter" && e.preventDefault() };

  return createPortal(
    <dialog
      ref={dialog}
      class="confirm"
      aria-labelledby="page-info-title"
      onKeyDown={(e) => {
        // 下の画面のショートカットを働かせない
        e.stopPropagation();
        if (e.key === "Escape" && !isImeKey(e)) {
          e.preventDefault();
          onClose();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        class="notebook-form page-info"
        onSubmit={(e) => {
          e.preventDefault();
          onSave((now) => setOkf(now, Object.entries(v)));
        }}
      >
        <h2 id="page-info-title">ページ情報</h2>
        <label class="notebook-name">
          種類
          <input list="page-info-types" value={v.type} placeholder={DEFAULT_TYPE} maxLength={40} autocomplete="off" onInput={set("type")} {...field} />
          <datalist id="page-info-types">
            {OKF_TYPES.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </label>
        <label class="notebook-name">
          状態
          <select value={v.status} onChange={set("status")}>
            <option value="">決めない</option>
            {OKF_STATUS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            {v.status && !known && <option value={v.status}>{v.status}</option>}
          </select>
        </label>
        <label class="notebook-name">
          説明
          <input value={v.description} placeholder="1文で" maxLength={300} autocomplete="off" onInput={set("description")} {...field} />
        </label>
        <label class="notebook-name">
          対象のURL
          <input value={v.resource} placeholder="このページが説明している物の場所" autocomplete="off" onInput={set("resource")} {...field} />
        </label>
        {(v.status === "deprecated" || v.superseded_by) && (
          <label class="notebook-name">
            代わりのページ
            <input value={v.superseded_by} placeholder="名前か URL" autocomplete="off" onInput={set("superseded_by")} {...field} />
          </label>
        )}
        <p class="muted">
          どれも空のままで構いません。本文の一番上に出ます。
          {okf && (
            <button type="button" class="ghost small" onClick={onSource}>
              YAML のまま直す
            </button>
          )}
        </p>
        <div class="confirm-actions">
          <button type="button" class="confirm-cancel" onClick={onClose}>
            キャンセル
          </button>
          <button type="submit" class="notebook-ok">
            保存
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
