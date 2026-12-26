import { imageName } from "./imageSize";
import { headingKey, headingsOf } from "./headings";

/** URL の # の後ろ。かっこは Markdown のリンクを閉じてしまうので、これも書き換える */
export const anchorOf = (heading: string) => encodeURIComponent(heading).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** リンクは [表示名](/p/ID) の形。名前を変えた時、表示名が旧名のまま（見出しへのリンクは「旧名 › 見出し」）のリンクだけ新しい名前にする */
export function renameLinks(body: string, id: string, from: string, to: string) {
  const old = from.replace(/[[\]]/g, "");
  const label = to.replace(/[[\]]/g, "") || "無題";
  if (!old || old === label) return body;
  return body.replace(/\[(差し込み[：:])?([^[\]]*)\]\(\/p\/([\w-]*)(#[^()]*)?\)/g, (m, embed: string | undefined, text: string, page: string, h: string | undefined) => {
    if (page !== id || (text !== old && !text.startsWith(`${old} › `))) return m;
    return `[${embed ?? ""}${label}${text.slice(old.length)}](/p/${id}${h ?? ""})`;
  });
}

const LINK_TO_HEADING = /\[(差し込み[：:])?([^[\]]*)\]\(\/p\/([\w-]+)#([^()]*)\)/g;

/** ページ id の見出しへのリンクの行き先を変える。to は見出し（headingKey の形）を受け取り、新しい行き先を返す（変えないなら null）。表示名は、見出しの名前のままの物だけ直す */
export function retargetHeadings(body: string, id: string, to: (heading: string) => { id: string; heading: string } | null): string {
  if (!body.includes(`/p/${id}#`)) return body;
  return body.replace(LINK_TO_HEADING, (m, embed: string | undefined, text: string, page: string, hash: string) => {
    if (page !== id) return m;
    let from = hash;
    try {
      from = decodeURIComponent(hash);
    } catch {
      /* そのまま比べる */
    }
    const next = to(headingKey(from));
    if (!next) return m;
    const name = next.heading.replace(/[[\]]/g, "");
    const cut = text.lastIndexOf(" › ") < 0 ? 0 : text.lastIndexOf(" › ") + 3;
    const label = name && headingKey(text.slice(cut)) === headingKey(from) ? text.slice(0, cut) + name : text;
    return `[${embed ?? ""}${label}](/p/${next.id}${next.heading ? `#${anchorOf(next.heading)}` : ""})`;
  });
}

/** 見出しの下の、最初の文字のある行 */
const firstLine = (lines: string[], line: number) => lines.slice(line).find((l) => l.trim())?.trim() ?? "";
function alike(a: string, b: string) {
  const [x, y] = [[...headingKey(a)], new Set(headingKey(b))];
  return x.filter((c) => y.has(c)).length * 2 >= Math.max(x.length, [...headingKey(b)].length);
}

/**
 * before から after への編集で、名前の変わった見出し（元の名前 → 新しい名前）。
 * 名前を消して打ち直している途中（「## 」だけの行がある）なら null。消して別の節を書いた時は、名前の変更とみなさない
 */
export function renamedHeadings(before: string, after: string): Map<string, string> | null {
  const [a, b] = [headingsOf(before, 6), headingsOf(after, 6)];
  const out = new Map<string, string>();
  const [had, has] = [new Set(a.map((h) => headingKey(h.text))), new Set(b.map((h) => headingKey(h.text)))];
  if (a.every((h) => has.has(headingKey(h.text)))) return out;
  if (/^#{1,6}[ \t]*$/m.test(after)) return null;
  const [old, now] = [before.split("\n"), after.split("\n")];
  // 変わっていない見出しで区切り、その間にある見出しが同じ数なら、順に対応させる
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const [gone, came] = [[] as typeof a, [] as typeof b];
    for (let h = a[i]; h && !has.has(headingKey(h.text)); h = a[++i]) gone.push(h);
    for (let h = b[j]; h && !had.has(headingKey(h.text)); h = b[++j]) came.push(h);
    if (gone.length === came.length)
      gone.forEach((g, k) => {
        const c = came[k];
        if (c && c.level === g.level && (alike(g.text, c.text) || firstLine(old, g.line) === firstLine(now, c.line))) out.set(headingKey(g.text), c.text);
      });
    if (!gone.length && !came.length) {
      i++;
      j++;
    }
  }
  return out;
}

/** 消した添付へのリンクと画像を、名前だけの文字にする */
export function withoutFile(body: string, name: string) {
  return body.replace(new RegExp(`!?\\[([^\\]\\n]*)\\]\\(/f/${escRe(name)}(?![\\w.])[^)\\n]*\\)`, "g"), (_m, label: string) => `${imageName(label).trim() || "添付"}（削除した添付）`);
}
