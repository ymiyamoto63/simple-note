import { createPortal } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { normalizeWorkspace } from "../../../shared/frontmatter";
import { isImeKey } from "../../kit/ime";
import { lastName, parentOf } from "../../note/workspace";
import { notebooks, putInNotebook, TEMPLATE_FOLDER, workspaces } from "../../store";

/** ノートブックを作るか、今あるノートブック（into）にワークスペースを入れる。done にはノートブックの名前と入れた数を渡す */
export function NotebookDialog({ into, order, onClose, onDone }: { into: string | null; order: string[]; onClose: () => void; onDone: (notebook: string, n: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState(new Set<string>());
  const [error, setError] = useState("");
  useLayoutEffect(() => dialog.current?.showModal(), []);

  const all = workspaces();
  const books = notebooks();
  // 「テンプレート」は一番上の段にある時だけ、ひな形として働く
  const list = order.filter((ws) => parentOf(ws) === null && ws !== into && ws !== TEMPLATE_FOLDER && !books.includes(ws) && !(into && all.includes(`${into}/${ws}`)));

  const submit = () => {
    const notebook = into ?? normalizeWorkspace(name);
    if (!notebook) return setError("名前を入れてください");
    if (parentOf(notebook) !== null) return setError("名前に / は使えません");
    if (!into && all.includes(notebook)) return setError(`「${notebook}」は、ワークスペースかノートブックにもうあります。別の名前にしてください`);
    onDone(notebook, putInNotebook(notebook, list.filter((ws) => chosen.has(ws))));
  };

  return createPortal(
    <dialog
      ref={dialog}
      class="confirm"
      aria-labelledby="notebook-title"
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
        class="notebook-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2 id="notebook-title">{into ? `「${into}」にワークスペースを入れる` : "ノートブックを作る"}</h2>
        {!into && (
          <label class="notebook-name">
            名前
            <input
              value={name}
              maxLength={40}
              autofocus
              placeholder="例：A社 販売管理"
              aria-invalid={!!error}
              onInput={(e) => {
                setName(e.currentTarget.value);
                setError("");
              }}
              onKeyDown={(e) => isImeKey(e) && e.key === "Enter" && e.preventDefault()}
            />
          </label>
        )}
        {error && <p class="notebook-error" role="alert">{error}</p>}
        {list.length > 0 && (
          <fieldset>
            <legend>{into ? "入れるワークスペース" : "入れるワークスペース（後からでも入れられます）"}</legend>
            {list.map((ws) => (
              <label key={ws}>
                <input
                  type="checkbox"
                  checked={chosen.has(ws)}
                  onChange={() => {
                    const next = new Set(chosen);
                    if (!next.delete(ws)) next.add(ws);
                    setChosen(next);
                  }}
                />
                <span>{lastName(ws)}</span>
              </label>
            ))}
          </fieldset>
        )}
        <p class="muted">{into && !list.length ? "入れられるワークスペースがありません。" : "全員の左メニューに反映されます。"}</p>
        <div class="confirm-actions">
          <button type="button" class="confirm-cancel" onClick={onClose}>
            キャンセル
          </button>
          <button type="submit" class="notebook-ok" disabled={!!into && !chosen.size}>
            {into ? "入れる" : "作る"}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
