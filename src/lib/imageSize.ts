/** 画像の幅。Markdown のまま持てるよう、![名前|400](URL) のように名前の後ろに書く（Obsidian と同じ書き方） */
const SIZE = /\|(\d{2,4})(?:x\d+)?$/;
export const imageWidth = (alt: string) => Number(SIZE.exec(alt)?.[1]) || null;
export const imageName = (alt: string) => alt.replace(SIZE, "");
export const withWidth = (alt: string, width: number | null) => imageName(alt) + (width ? `|${Math.round(width)}` : "");
