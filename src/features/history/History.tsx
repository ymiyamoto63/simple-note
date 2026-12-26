import { useEffect, useState } from "preact/hooks";
import type { Page, VersionMeta } from "../../../shared/types";
import { listVersions, versionContent } from "../../store";
import { errorText } from "../../kit/errorText";
import { Icon } from "../../kit/icons";
import { useCloseKey } from "../../kit/useCloseKey";
import { dateTime, nameOf, timeAgo } from "../../kit/util";
import { Diff } from "./Diff";

/** 履歴はサーバーが「10分おき」か「編集者が替わった時」に控えた版 */
export function History({ current, onClose, onRestore }: { current: Page; onClose: () => void; onRestore: (title: string, body: string) => void }) {
  const [list, setList] = useState<VersionMeta[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [body, setBody] = useState<{ title: string; body: string } | null>(null);
  const [err, setErr] = useState("");
  const [bodyErr, setBodyErr] = useState("");
  const close = useCloseKey(onClose);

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

  return (
    <div class="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="drawer">
        <div class="drawer-head">
          <h3>履歴</h3>
          <button ref={close} class="icon" title="閉じる（Esc）" aria-label="閉じる" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div class={"drawer-body" + (sel === null ? "" : " has-version")}>
          <div class="versions">
            <div class="version is-current">
              現在の版<span class="muted">{dateTime(current.updatedAt)}・{nameOf(current.updatedBy)}</span>
            </div>
            {err && <p class="muted">{err}</p>}
            {list === null && <p class="muted">読み込み中…</p>}
            {list?.length === 0 && !err && <p class="muted">まだ履歴はありません。</p>}
            {list?.map((v) => (
              <button key={v.id} class={"version" + (sel === v.id ? " is-selected" : "")} onClick={() => setSel(v.id)}>
                {dateTime(v.createdAt)}
                <span class="muted">
                  {nameOf(v.author)}
                  {Date.now() - v.createdAt < 7 * 86400_000 && `・${timeAgo(v.createdAt)}`}
                </span>
              </button>
            ))}
          </div>
          <div class="version-view">
            {sel !== null && (
              <button class="ghost small version-back" onClick={() => setSel(null)}>
                <Icon name="back" size={14} />
                版の一覧
              </button>
            )}
            {sel === null ? (
              <p class="muted">版を選ぶと、現在の版との差分を表示します</p>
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
                {body.title !== current.title && (
                  <p class="version-title">
                    題名：<del>{body.title || "無題"}</del> → <ins>{current.title || "無題"}</ins>
                  </p>
                )}
                <p class="muted version-legend">
                  <span class="is-del">−</span> この版にだけある行　<span class="is-add">+</span> 今の版で足した行
                </p>
                <Diff key={sel} a={body.body} b={current.body} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
