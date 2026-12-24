import { useEffect, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { nameOf, timeAgo } from "../../kit/util";

/** 題名の下の「佐藤・3時間前に更新」。押すと履歴 */
export function LastEdit({ page, onClick }: { page: Page; onClick: () => void }) {
  // 開いたままでも「たった今」で止まらないように
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  const at = new Date(page.updatedAt);
  return (
    <button class="last-edit" title={`${at.toLocaleString("ja-JP", { dateStyle: "long", timeStyle: "short" })}（押すと履歴）`} onClick={onClick}>
      {[page.updatedBy && nameOf(page.updatedBy), `${timeAgo(page.updatedAt)}に更新`].filter(Boolean).join("・")}
    </button>
  );
}
