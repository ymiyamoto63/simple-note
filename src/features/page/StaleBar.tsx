import { dayKey } from "../../note/calendar";
import { Icon } from "../../kit/icons";
import { monthsLater, pageStale } from "../review/domain/stale";

const day = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;

/** ページを見直す日を決める欄。選ぶとすぐ決まる */
export function StaleBar({ body, onPick, onClose }: { body: string; onPick: (at: Date | null) => void; onClose: () => void }) {
  const now = pageStale(body);
  return (
    <div class="changes stale-bar" role="group" aria-label="見直す日">
      <span>
        見直す日
        <span class="muted">{now?.at ? day(now.at) : "その日になると、ホームの「見直し」に出ます"}</span>
      </span>
      {[3, 6, 12].map((n) => (
        <button key={n} type="button" title={day(monthsLater(n))} onClick={() => onPick(monthsLater(n))}>
          {n === 12 ? "1年後" : `${n}か月後`}
        </button>
      ))}
      <input
        type="date"
        aria-label="日付で選ぶ"
        value={now?.at ? dayKey(now.at) : ""}
        onChange={(e) => {
          const [y, m, d] = e.currentTarget.value.split("-").map(Number);
          // キーで打っている途中（0002年など）は待つ
          if (y && y > 1999 && m && d) onPick(new Date(y, m - 1, d));
        }}
      />
      {now && (
        <button type="button" onClick={() => onPick(null)}>
          なくす
        </button>
      )}
      <button type="button" class="icon" title="閉じる" aria-label="閉じる" onClick={onClose}>
        <Icon name="close" size={15} />
      </button>
    </div>
  );
}
