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
const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
const NONE = /^(?:なし|無し|特になし|特に無し|ありません|未定|-|―|—)?[。.]?$/;

/** 見出しの文字が決定・未決のどちらか。「3. 決定事項（12/24）」「■本日の決定事項：」のような飾りは無視する */
export function kindOf(heading: string): Decision["kind"] | null {
  const s = plainText(heading)
    .replace(/^[\s#*■●◆【]*(?:\d+(?:[.．)）]\d*)*[.．)）]?\s*)?/, "")
    .replace(/\s*[（(].*$/, "")
    .replace(/[\s*】:：#]+$/, "")
    .replace(/^(?:本日|今日|今回|会議|主|前回まで)[のな]/, "");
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
