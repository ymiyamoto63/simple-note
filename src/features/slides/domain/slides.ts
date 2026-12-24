import { headingsOf } from "../../../note/headings";
import { sectionOf } from "../../../note/section";

/** 発表表示の1枚。title が無い1枚は、見出しの前に書いた文 */
export type Slide = { title: string; body: string };

/**
 * ページを見出しごとに区切る。区切るのは # と ##（どちらも無ければ、一番大きい見出し）で、それより下の見出しは同じ1枚に入れる。
 * 1枚目はページの題名。
 */
export function slidesOf(title: string, body: string): Slide[] {
  const text = sectionOf(body) ?? "";
  const heads = headingsOf(text, 6);
  const cut = Math.max(2, Math.min(...heads.map((h) => h.level)));
  const starts = heads.filter((h) => h.level <= cut);
  const lines = text.split("\n");
  const intro = lines.slice(0, (starts[0]?.line ?? lines.length + 1) - 1).join("\n").trim();
  const out: Slide[] = [{ title: title.trim() || "無題", body: intro }];
  starts.forEach((h, i) => {
    out.push({ title: h.text, body: lines.slice(h.line, (starts[i + 1]?.line ?? lines.length + 1) - 1).join("\n").trim() });
  });
  return out;
}
