import { searchFold } from "../../../../shared/normalize";
import { nameOnly } from "../../../../shared/people";

export type ParsedQuery = {
  terms: string[];
  folder: string | null;
  /** 最後に更新した人（名前の一部） */
  by: string | null;
  /** 更新日時の範囲（from 以上 to 未満のミリ秒） */
  updated: { from: number; to: number } | null;
  text: string;
};

const DAY = /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/;

/** 「今週」「先月」「7日」「12/18」「2026-12」などを期間にする。読めなければ null */
export function parsePeriod(s: string, now = new Date()): { from: number; to: number } | null {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const range = (a: Date, b: Date) => ({ from: a.getTime(), to: b.getTime() });
  const monday = d - ((now.getDay() + 6) % 7);
  switch (s) {
    case "今日":
      return range(new Date(y, m, d), new Date(y, m, d + 1));
    case "昨日":
      return range(new Date(y, m, d - 1), new Date(y, m, d));
    case "今週":
      return range(new Date(y, m, monday), new Date(y, m, monday + 7));
    case "先週":
      return range(new Date(y, m, monday - 7), new Date(y, m, monday));
    case "今月":
      return range(new Date(y, m, 1), new Date(y, m + 1, 1));
    case "先月":
      return range(new Date(y, m - 1, 1), new Date(y, m, 1));
  }
  const last = /^(\d{1,3})日$/.exec(s);
  if (last) return range(new Date(y, m, d - Number(last[1]) + 1), new Date(y, m, d + 1));
  const full = DAY.exec(s);
  if (full) {
    const [yy, mm] = [Number(full[1]), Number(full[2]) - 1];
    if (mm < 0 || mm > 11) return null;
    return full[3] ? range(new Date(yy, mm, Number(full[3])), new Date(yy, mm, Number(full[3]) + 1)) : range(new Date(yy, mm, 1), new Date(yy, mm + 1, 1));
  }
  const md = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (md && Number(md[1]) >= 1 && Number(md[1]) <= 12) {
    // 年を省いたら、いちばん近い過去の日
    const yy = new Date(y, Number(md[1]) - 1, Number(md[2])) > now ? y - 1 : y;
    return range(new Date(yy, Number(md[1]) - 1, Number(md[2])), new Date(yy, Number(md[1]) - 1, Number(md[2]) + 1));
  }
  return null;
}

/** 「in:ワークスペース」「by:名前」「更新:今週」を同じ入力欄で受け付ける（in: は配下の入れ子も含む） */
export function parseQuery(q: string, now = new Date()): ParsedQuery {
  const out: ParsedQuery = { terms: [], folder: null, by: null, updated: null, text: "" };
  for (const w of q.trim().split(/[\s　]+/)) {
    if (!w) continue;
    const [, name = "", value = ""] = /^(in|by|更新)[:：](.+)$/i.exec(w) ?? [];
    const key = name.toLowerCase();
    if (key === "in") out.folder = value;
    else if (key === "by") out.by = value;
    else {
      const period = key === "更新" ? parsePeriod(value.normalize("NFKC"), now) : null;
      if (period) out.updated = period;
      else out.terms.push(w);
    }
  }
  out.text = out.terms.join(" ");
  return out;
}

export type Filter = Pick<ParsedQuery, "folder" | "by" | "updated">;
export const hasFilter = (f: Filter) => !!(f.folder || f.by || f.updated);

/** 絞り込みに合うか。by は searchFold 済みの名前と比べる */
export function matcher(f: Filter) {
  const folder = f.folder ? searchFold(f.folder) : null;
  const by = f.by ? searchFold(f.by) : null;
  return (p: { folder: string | null; updatedBy: string; updatedAt: number }) => {
    if (folder) {
      const own = searchFold(p.folder ?? "");
      if (own !== folder && !own.startsWith(folder + "/")) return false;
    }
    if (by && !searchFold(nameOnly(p.updatedBy)).includes(by)) return false;
    return !f.updated || (p.updatedAt >= f.updated.from && p.updatedAt < f.updated.to);
  };
}
