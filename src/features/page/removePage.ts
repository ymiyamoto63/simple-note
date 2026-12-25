import { confirmRemove } from "../../kit/confirmRemove";
import { errorText } from "../../kit/errorText";
import { shrinkPageRow } from "../../kit/feel";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";
import { deletePage, recordUndo, restorePage, state } from "../../store";

/**
 * 確認してから、ページを1つゴミ箱へ移す。左メニューとページの … のどちらから消しても、同じ確認と戻し方にする。
 * onLeave があれば、消すのは開いているページなので、ホームへ移ってから呼ぶ
 */
export async function removePage(id: string, onLeave?: () => void) {
  const asked = state.pages.get(id);
  if (!asked) return;
  const title = asked.title || "無題";
  const yes = await confirmRemove({
    title: `「${title}」を削除しますか？`,
    ...(asked.etag !== null ? { text: "ゴミ箱へ移動します。30日間は元に戻せます。" } : { final: "まだ保存されていないため、元に戻せません。" }),
    ok: "削除",
  });
  // 答えを待つ間に、保存されたり、ほかの人が消したりしていることがある
  const page = state.pages.get(id);
  if (!yes || !page) return;
  const saved = page.etag !== null;
  shrinkPageRow(id);
  const done = deletePage(id);
  if (saved) {
    let restoredId: string | null = null;
    recordUndo({
      undo: async () => {
        await done;
        restoredId = await restorePage(id);
      },
      redo: async () => {
        if (restoredId) await deletePage(restoredId);
      },
    });
  }
  if (onLeave) {
    navigate("/", true);
    onLeave();
  }
  toast(
    saved ? `「${title}」をゴミ箱に移しました` : `「${title}」を削除しました`,
    saved
      ? {
          label: "元に戻す",
          run: () =>
            void done
              .then(async () => {
                const back = await restorePage(id);
                if (back) navigate(`/p/${back}`);
              })
              .catch((e) => toast(`元に戻せませんでした。${errorText(e)}`)),
        }
      : undefined,
  );
}
