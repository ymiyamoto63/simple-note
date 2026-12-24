import type { Page } from "../../../../shared/types";
import { readOkf } from "../../../../shared/okf";
import { fenceScanner } from "../../../note/fence";
import { LABEL } from "../../../note/nextPage";
import { splitRow } from "../../tables/domain/table";
import { plainText } from "../../tasks/domain/tasks";

/** 「決定事項」「未決事項」の見出しの下に書いた1行。raw はその行そのもの（開いた時に光らせる） */
export type Decision = { kind: "decided" | "open"; raw: string; text: string; sub: boolean };

const DECIDED = /^(?:決定事項|決定|決まったこと|決めたこと|合意事項)$/;
const OPEN = /^(?:未決事項|未決定事項|未決|未定事項|決まっていないこと|保留事項|保留)$/;
export const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
/** 「なし」とだけ書いた行。空の項目も */
export const NONE = /^(?:なし|無し|特になし|特に無し|ありません|未定|-|―|—)?[。.]?$/;

/** 見出しの文字。「3. 決定事項（12/24）」「■本日の決定事項：」のような飾りは除く */
export const bareHeading = (heading: string) =>
  plainText(heading)
    .replace(/^[\s#*■●◆【]*(?:\d+(?:[.．)）]\d*)*[.．)）]?\s*)?/, "")
    .replace(/\s*[（(].*$/, "")
    .replace(/[\s*】:：#]+$/, "")
    .replace(/^(?:本日|今日|今回|会議|主|前回まで)[のな]/, "");

/** 見出しの文字が決定・未決のどちらか */
export function kindOf(heading: string): Decision["kind"] | null {
  const s = bareHeading(heading);
  return DECIDED.test(s) ? "decided" : OPEN.test(s) ? "open" : null;
}

export function parseDecisions(body: string): Decision[] {
  if (!/決|合意|保留|未定/.test(body)) return [];
  const out: Decision[] = [];
  const lines = body.slice(readOkf(body)?.end ?? 0).split("\n");
  const inFence = fenceScanner();
  let cur: { kind: Decision["kind"]; level: number } | null = null;
  lines.forEach((raw, i) => {
    if (inFence(raw)) return;
    const h = HEADING.exec(raw);
    if (h || LABEL.test(raw)) {
      const level = h?.[1]?.length ?? 7;
      const kind = kindOf(h?.[2] ?? raw);
      if (kind) cur = { kind, level };
      else if (cur && level <= cur.level) cur = null;
      return;
    }
    if (!cur || !raw.trim() || /^\s*(?:<[^>]+>\s*)+$/.test(raw) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) return;
    if (/^\s*\|/.test(raw)) {
      const rule = /^(?=.*-)(?=.*\|)[\s:|-]+$/;
      // 表の見出しの行と区切りの行は中身ではない
      if (rule.test(raw) || rule.test(lines[i + 1] ?? "")) return;
      const text = splitRow(raw).map(plainText).filter(Boolean).join("　");
      if (text) out.push({ kind: cur.kind, raw, text, sub: false });
      return;
    }
    const [, lead = "", check = "", rest = raw] = /^([\s>]*)(?:(?:[-*+]|\d+[.)])\s+|・)?(?:\[([ xX])\]\s*)?(.*)$/.exec(raw) ?? [];
    // 済んだ印の付いた未決事項は、もう未決ではない
    if (cur.kind === "open" && check.trim()) return;
    const text = plainText(rest);
    if (!NONE.test(text)) out.push({ kind: cur.kind, raw, text, sub: lead.length > 1 });
  });
  return out;
}

const cache = new WeakMap<Page, Decision[]>();
export function decisionsOf(page: Page): Decision[] {
  let d = cache.get(page);
  if (!d) cache.set(page, (d = parseDecisions(page.body)));
  return d;
}

const indentOf = (raw: string) => raw.length - raw.replace(/^[\s>]*/, "").length;
/** 行頭の字下げ・箇条書きの記号・チェックを外した中身 */
export const itemText = (raw: string) => raw.replace(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+|・)?(?:\[[ xX]\]\s*)?/, "");

/** その場で決定にできる行か（表の中の行は、列の意味が分からないので移せない） */
export const canDecide = (d: Decision) => d.kind === "open" && !/^\s*\|/.test(d.raw);

/**
 * 未決の1行を、同じページの「決定事項」の最後へ「- 項目 → 結論」として移した本文を返す。下に字下げした補足も一緒に移す。
 * 「決定事項」が無ければ、未決の見出しの前に同じ形で作る。その行が見つからなければ null（ほかの人が書き換えた）
 */
export function decide(body: string, raw: string, conclusion: string): string | null {
  const start = readOkf(body)?.end ?? 0;
  const lines = body.slice(start).split("\n");
  const inFence = fenceScanner();
  const heads: { at: number; level: number; kind: Decision["kind"] | null }[] = [];
  const fenced = lines.map((l, i) => {
    if (inFence(l)) return true;
    const h = HEADING.exec(l);
    if (h || LABEL.test(l)) heads.push({ at: i, level: h?.[1]?.length ?? 7, kind: kindOf(h?.[2] ?? l) });
    return false;
  });
  /** 見出しの下が終わる行（次の同じ段か上の段の見出し、または決定・未決の見出し） */
  const endOf = (h: (typeof heads)[number]) => heads.find((x) => x.at > h.at && (x.level <= h.level || x.kind))?.at ?? lines.length;
  const open = heads.find((h) => h.kind === "open" && lines.slice(h.at + 1, endOf(h)).some((l, i) => l === raw && !fenced[h.at + 1 + i]));
  if (!open) return null;
  const from = lines.findIndex((l, i) => i > open.at && l === raw && !fenced[i]);
  const end = endOf(open);
  const indent = indentOf(raw);
  let to = from + 1;
  for (let l = lines[to]; to < end && l?.trim() && indentOf(l) > indent; l = lines[to]) to++;

  const text = itemText(raw).trim();
  const answer = conclusion.replace(/\s+/g, " ").trim();
  const moved = [`- ${text}${answer ? ` → ${answer}` : ""}`, ...lines.slice(from + 1, to).map((l) => l.slice(indent))];
  const rest = [...lines.slice(open.at + 1, from), ...lines.slice(to, end)];
  const after = rest.some((l) => l.trim()) ? [...lines.slice(0, from), ...lines.slice(to)] : [...lines.slice(0, from), "- なし", ...lines.slice(to)];

  const decided = heads.find((h) => h.kind === "decided");
  if (!decided) {
    const title = (lines[open.at] ?? "").replace(/未決定事項|未決事項|未決|未定事項|決まっていないこと|保留事項|保留/, "決定事項");
    after.splice(open.at, 0, title, ...moved, "");
  } else {
    // 未決より後ろにある時は、行が減った（「- なし」を足した）分だけずれている
    const shift = decided.at > open.at ? after.length - lines.length : 0;
    let at = endOf(decided) + shift;
    while (at > decided.at + shift + 1 && !after[at - 1]?.trim()) at--;
    const last = after[at - 1] ?? "";
    // 「なし」とだけ書いてあれば置き換える
    const none = at - 1 > decided.at + shift && NONE.test(plainText(itemText(last)));
    after.splice(none ? at - 1 : at, none ? 1 : 0, ...moved);
  }
  return body.slice(0, start) + after.join("\n");
}
