/**
 * 線画アイコン。絵文字は端末ごとに見た目も大きさも違うので、画面の枠に使う分だけ SVG にそろえる。
 * 画像ファイルを読まない（インラインの path だけ）ので表示は速いまま。色は文字色（currentColor）に従う。
 */
const PATHS = {
  menu: "M4 6h16M4 12h16M4 18h16",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4",
  pin: "M8.5 3.5h7l-1 6.5 3.5 3.5v2H6v-2L9.5 10zM12 15.5V21",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  overview: "M4 5h7v6H4zM14 5h6v4h-6zM14 12h6v7h-6zM4 14h7v5H4z",
  run: "M8 5l11 7-11 7z",
  toc: "M4 6h11M4 12h16M4 18h9",
  split: "M4 5h16v14H4zM12 5v14",
  mic: "M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM6 11a6 6 0 0 0 12 0M12 17v4",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  page: "M7 3h7l4 4v14H7zM14 3v4h4",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7z",
  check: "M5 5h14v14H5zM8.5 12l2.5 2.5 4.5-5",
  done: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6L6 18",
  open: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  pencil: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  chevron: "M9 6l6 6-6 6",
  folderPlus: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6M9 13h6",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2",
  back: "M15 6l-6 6 6 6",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, filled = false }: { name: IconName; size?: number; filled?: boolean }) {
  // more は点なので太い丸キャップで描く
  const w = name === "more" ? 3 : 1.8;
  return (
    <svg class={name === "done" ? "ic ic-done" : "ic"} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke="currentColor" stroke-width={w} stroke-linecap="round" stroke-linejoin="round">
      <path d={PATHS[name]} pathLength={name === "done" ? 1 : undefined} />
    </svg>
  );
}
