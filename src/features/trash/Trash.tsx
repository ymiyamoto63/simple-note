import { useEffect, useState } from "preact/hooks";
import type { TrashItem } from "../../../shared/types";
import { navigate } from "../../kit/router";
import { listTrash, purgePage, restorePage } from "../../store";
import { errorText } from "../../kit/errorText";
import { toast } from "../../kit/toast";
import { nameOf, timeAgo } from "../../kit/util";

export function Trash() {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    void listTrash()
      .then(setItems)
      .catch((e) => (setItems([]), setErr(errorText(e))));
  }, []);
  return (
    <div class="home">
      <section>
        <h2>ゴミ箱</h2>
        <p class="muted">削除したページは30日間ここに残り、その後完全に消えます。</p>
        {err && <p class="muted">{err}</p>}
        {items === null && <p class="muted">読み込み中…</p>}
        {items?.length === 0 && !err && <p class="muted">空です</p>}
        {items?.map((it) => (
          <div key={it.itemId} class="row">
            <span class="row-title">{it.title || "無題"}</span>
            <span class="row-meta">
              {nameOf(it.deletedBy)}が{timeAgo(it.deletedAt)}に削除・あと{Math.max(1, 30 - Math.floor((Date.now() - it.deletedAt) / 86400_000))}日で完全に消えます
            </span>
            <button
              class="ghost small"
              onClick={async () => {
                try {
                  const id = await restorePage(it.itemId);
                  if (id) navigate(`/p/${id}`);
                  else toast("このページはもう残っていません");
                } catch (e) {
                  toast(`元に戻せませんでした。${errorText(e)}`);
                }
              }}
            >
              元に戻す
            </button>
            <button
              class="ghost small danger"
              onClick={async () => {
                if (!confirm(`「${it.title || "無題"}」を完全に消しますか？ 元に戻せません。\n履歴と、このページだけで使っている添付も消えます。`)) return;
                try {
                  await purgePage(it.itemId);
                  setItems((now) => now && now.filter((x) => x.itemId !== it.itemId));
                } catch (e) {
                  toast(`消せませんでした。${errorText(e)}`);
                }
              }}
            >
              完全に消す
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
