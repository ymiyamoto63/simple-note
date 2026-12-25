import { toast } from "../../kit/toast";
import { notebooks, watchedWs, watchWs } from "../../store";

/** ワークスペースを見守る・やめる操作。上の段ごと見守っている時は、その段の見守りをやめる */
export function watchAction(ws: string) {
  const by = watchedWs(ws);
  return {
    on: by !== null,
    label: by === null ? `この${notebooks().includes(ws) ? "ノートブック" : "ワークスペース"}を見守る` : by === ws ? "見守りをやめる" : `「${by}」の見守りをやめる`,
    run: () => {
      watchWs(by ?? ws, by === null);
      toast(by === null ? `「${ws}」に新しいページや更新があったら 🔔 でお知らせします` : `「${by}」の見守りをやめました`);
    },
  };
}
