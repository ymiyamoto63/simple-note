import { useEffect, useState } from "preact/hooks";
import type { Page, VersionMeta } from "../../../shared/types";
import { lineDiff } from "../../note/merge";
import { listVersions, versionContent } from "../../store";
import { errorText } from "../../kit/errorText";
import { nameOf, timeAgo } from "../../kit/util";

/** 履歴はサーバーが「10分おき」か「編集者が替わった時」に控えた版 */
export function History({ current, onClose, onRestore }: { current: Page; onClose: () => void; onRestore: (title: string, body: string) => void }) {
  const [list, setList] = useState<VersionMeta[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [body, setBody] = useState<{ title: string; body: string } | null>(null);
  const [err, setErr] = useState("");
  const [bodyErr, setBodyErr] = useState("");

  useEffect(() => {
    void listVersions(current)
      .then(setList)
      .catch((e) => (setList([]), setErr(errorText(e))));
  }, [current.id]);
  useEffect(() => {
    if (sel === null) return;
    setBody(null);
    setBodyErr("");
    let live = true;
    versionContent(current, sel).then(
      (b) => live && setBody(b),
      (e) => live && setBodyErr(`この版を読み込めませんでした。${errorText(e)}`),
    );
    return () => void (live = false);
  }, [sel]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  return (
    <div class="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="drawer">
        <div class="drawer-head">
          <h3>履歴</h3>
          <button class="icon" onClick={onClose}>
            ×
          </button>
        </div>
        <div class="drawer-body">
          <div class="versions">
            <div class="version is-current">
              現在の版<span class="muted">{nameOf(current.updatedBy)}・{timeAgo(current.updatedAt)}</span>
            </div>
            {err && <p class="muted">{err}</p>}
            {list === null && <p class="muted">読み込み中…</p>}
            {list?.length === 0 && !err && <p class="muted">まだ履歴はありません。</p>}
            {list?.map((v) => (
              <button key={v.id} class={"version" + (sel === v.id ? " is-selected" : "")} onClick={() => setSel(v.id)}>
                {timeAgo(v.createdAt)}
                <span class="muted">
                  {nameOf(v.author)}
                  {v.count > 1 ? `・${v.count}回の保存` : ""}
                </span>
              </button>
            ))}
          </div>
          <div class="version-view">
            {sel === null ? (
              <p class="muted">左の版を選ぶと、現在の版との差分を表示します</p>
            ) : bodyErr ? (
              <p class="muted">{bodyErr}</p>
            ) : !body ? (
              <p class="muted">読み込み中…</p>
            ) : (
              <>
                <div class="version-actions">
                  <button class="primary" onClick={() => onRestore(body.title, body.body)}>
                    この版に戻す
                  </button>
                  <span class="muted">戻しても今の版は履歴に残ります</span>
                </div>
                <pre class="diff">
                  {lineDiff(body.body, current.body).map((d, i) => (
                    <div key={i} class={`diff-${d.kind}`}>
                      {d.kind === "add" ? "+ " : d.kind === "del" ? "− " : "  "}
                      {d.text}
                    </div>
                  ))}
                </pre>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
