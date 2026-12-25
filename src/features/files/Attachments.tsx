import { useEffect, useState } from "preact/hooks";
import type { Page, PageFile } from "../../../shared/types";
import { confirmRemove } from "../../kit/confirmRemove";
import { errorText } from "../../kit/errorText";
import { pageFiles, removeFile } from "../../store";
import { toast } from "../../kit/toast";
import { fileSize } from "../../kit/util";

/** このページで使っている添付の一覧。間違えて貼った物を、履歴から外れた後でも完全に消せるようにする */
export function Attachments({ page, onClose }: { page: Page; onClose: () => void }) {
  const [list, setList] = useState<PageFile[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    pageFiles(page).then(setList, (e) => (setList([]), setErr(errorText(e))));
  }, [page.id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  const remove = async (f: PageFile) => {
    const label = f.label || f.name;
    const others = f.others ? `ほかの${f.others}ページでも使っていて、そちらでも開けなくなります。` : "";
    const yes = await confirmRemove({
      title: `「${label}」を完全に消しますか？`,
      final: `元に戻せません。${others}`,
      text: "バックアップなどのコピーからも、次の回に消えます。すでに開いた人の端末には残ることがあります。",
      ok: "完全に消す",
    });
    if (!yes) return;
    setBusy(f.name);
    try {
      await removeFile(page.id, f.name);
      setList((now) => now && now.filter((x) => x.name !== f.name));
      toast(`「${label}」を完全に消しました`);
    } catch (e) {
      toast(`消せませんでした。${errorText(e)}`);
    } finally {
      setBusy("");
    }
  };

  return (
    <div class="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="drawer attachments" role="dialog" aria-label="添付ファイル">
        <div class="drawer-head">
          <h3>添付ファイル</h3>
          <button class="icon" aria-label="閉じる" onClick={onClose}>
            ×
          </button>
        </div>
        <div class="attachment-list">
          <p class="muted">本文からリンクを消しても、ファイルはサーバーに残ります。間違えて貼った物は、ここで完全に消せます。</p>
          {err && <p class="muted">{err}</p>}
          {list === null && <p class="muted">読み込み中…</p>}
          {list?.length === 0 && !err && <p class="muted">このページに添付はありません。</p>}
          {list?.map((f) => (
            <div key={f.name} class="row">
              <span class="row-title">{f.label || f.name}</span>
              <span class="row-meta">
                {[fileSize(f.size), !f.current && "履歴にだけある", f.others > 0 && `ほか${f.others}ページでも使用`].filter(Boolean).join("・")}
              </span>
              <button class="ghost small" disabled={!!busy} onClick={() => void remove(f)}>
                {busy === f.name ? "消しています…" : "完全に消す"}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
