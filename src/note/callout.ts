/** 注意書き（> [!NOTE]）。GitHub と同じ書き方で、Obsidian などのよく使う種類も近い物で見せる */
export type Callout = { type: string; label: string };
export const CALLOUTS: Callout[] = [
  { type: "NOTE", label: "補足" },
  { type: "TIP", label: "ヒント" },
  { type: "IMPORTANT", label: "重要" },
  { type: "WARNING", label: "注意" },
  { type: "CAUTION", label: "警告" },
];
const SAME: Record<string, string> = { INFO: "NOTE", HINT: "TIP", SUCCESS: "TIP", ATTENTION: "WARNING", DANGER: "CAUTION", ERROR: "CAUTION" };

/** 引用の1行目（> は除いた物）が注意書きの始まりか。length は [!…] の長さ。後ろに文字があれば、それが見出しになる */
export function readCallout(line: string): (Callout & { length: number; title: string }) | null {
  const m = /^\[!(\w+)\][+-]?(?=\s|$)/.exec(line);
  if (!m) return null;
  const type = (m[1] ?? "").toUpperCase();
  const c = CALLOUTS.find((x) => x.type === (SAME[type] ?? type)) ?? CALLOUTS[0];
  return c ? { ...c, length: m[0].length, title: line.slice(m[0].length).trim() } : null;
}
