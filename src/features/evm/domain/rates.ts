import { fenceScanner } from "../../../../shared/fence";
import { fold } from "../../../../shared/normalize";
import { fullName } from "../../../../shared/people";
import type { Page } from "../../../../shared/types";
import { clean } from "../../schedule/domain/schedule";
import { isTableRule, splitRow } from "../../tables/domain/table";
import { parseNum, plain } from "../../tables/domain/tableView";

/**
 * 単価表。題名が「単価表」で終わるページの、次の2つの表を読む。
 *   ランク・単価                 ランクごとの単価。「標準単価」の行は、ランクの決まっていない人に使う
 *   名前・ランク（・個別の単価）   人のランク。個別の単価があれば、ランクの単価より先に使う
 * 「1人月：20人日」「1人日：7時間」の行があれば、換算に使う。
 */
export type Unit = "人日" | "人時" | "人月";
type Price = { yen: number; per: Unit };
type Person = { name: string; rank: string; own: Price | null };
type Sheet = { pageId: string; ranks: [key: string, price: Price][]; /** ランクの名前（書いてあるとおり、上から順） */ rankNames: string[]; people: Person[]; monthDays: number | null; dayHours: number | null };
export type Rates = { pageIds: string[]; ranks: Map<string, Price>; /** 選べるランクの名前。標準単価は、ランクではないので入れない */ rankNames: string[]; people: Map<string, Person>; monthDays: number; dayHours: number };

export const isRatePage = (title: string) => title.trim().endsWith("単価表");

/** 「単価(万円/人日)」のような見出しから、金額の桁と単位を読む。書いていなければ円と人月 */
function priceReader(head: string) {
  const scale = head.includes("万円") ? 10_000 : head.includes("千円") ? 1000 : 1;
  const per: Unit = /人日|\/日/.test(head) ? "人日" : /人時|時間|\/時/.test(head) ? "人時" : "人月";
  return (cell: string): Price | null => {
    const n = parseNum(cell);
    if (!n || n.value < 0) return null;
    return { yen: n.value * (n.suffix === "万円" ? 10_000 : n.suffix === "千円" ? 1000 : scale), per };
  };
}

export function readSheet(page: Pick<Page, "id" | "body">): Sheet {
  const out: Sheet = { pageId: page.id, ranks: [], rankNames: [], people: [], monthDays: null, dayHours: null };
  const lines = page.body.split("\n");
  const inFence = fenceScanner();
  let read: ((cells: string[]) => void) | null = null;
  lines.forEach((l, i) => {
    if (inFence(l)) return;
    if (!/^\s*\|/.test(l)) {
      read = null;
      const text = plain(l).normalize("NFKC").replace(/\s/g, "");
      const num = (re: RegExp) => Number(re.exec(text)?.[1] ?? 0) || null;
      out.monthDays ??= num(/1人月[:=は]*(\d+(?:\.\d+)?)(?:人?日)/);
      out.dayHours ??= num(/1人日[:=は]*(\d+(?:\.\d+)?)(?:人時|時間|h)/i);
      return;
    }
    if (isTableRule(l)) return;
    const cells = splitRow(l);
    if (!isTableRule(lines[i + 1] ?? "")) return read?.(cells);
    const heads = cells.map(clean);
    const find = (re: RegExp) => heads.findIndex((h) => re.test(h));
    const [rank, price, name] = [find(/^(ランク|等級|グレード|rank)/), find(/単価/), find(/^(名前|氏名|担当|メンバー|name)/)];
    const priceOf = priceReader(heads[price] ?? "");
    const at = (row: string[], c: number) => plain(row[c] ?? "").trim();
    if (name >= 0 && (rank >= 0 || price >= 0)) read = (row) => at(row, name) && out.people.push({ name: at(row, name), rank: at(row, rank), own: priceOf(at(row, price)) });
    else if (rank >= 0 && price >= 0)
      read = (row) => {
        const value = priceOf(at(row, price));
        // 「G1/E1」は、G1 と E1 のどちらにも使う
        if (!value) return;
        const names = at(row, rank).split(/[/／、,]/).map((r) => r.trim()).filter(Boolean);
        for (const r of new Set([at(row, rank), ...names])) if (r) out.ranks.push([rankKey(r), value]);
        out.rankNames.push(...names);
      };
    else read = null;
  });
  return out;
}

const compact = (s: string) => fold(s).replace(/\s+/g, "");
const STANDARD = "標準";
const rankKey = (s: string) => compact(s).replace(/^標準単価$/, STANDARD);
export const sameRank = (a: string, b: string) => rankKey(a) === rankKey(b);
const personKey = (s: string) => compact(s.replace(/^[@＠]/, "")).replace(/(?:さん|様)$/, "");

/** 単価表に換算の行が無い時の値。会社の決まり */
const MONTH_DAYS = 20;
const DAY_HOURS = 7;

export function buildRates(sheets: Sheet[]): Rates {
  const out: Rates = { pageIds: sheets.map((s) => s.pageId), ranks: new Map(), rankNames: [], people: new Map(), monthDays: MONTH_DAYS, dayHours: DAY_HOURS };
  out.monthDays = sheets.find((s) => s.monthDays)?.monthDays ?? MONTH_DAYS;
  out.dayHours = sheets.find((s) => s.dayHours)?.dayHours ?? DAY_HOURS;
  for (const s of sheets) {
    for (const [name, price] of s.ranks) if (!out.ranks.has(name)) out.ranks.set(name, price);
    for (const name of s.rankNames) if (rankKey(name) !== STANDARD && !out.rankNames.some((n) => sameRank(n, name))) out.rankNames.push(name);
    for (const p of s.people) if (!out.people.has(personKey(p.name))) out.people.set(personKey(p.name), p);
  }
  return out;
}

export const hasRates = (r: Rates) => r.ranks.size > 0 || [...r.people.values()].some((p) => p.own);

const cache = new WeakMap<Page, Sheet>();
let last: { key: Sheet[]; rates: Rates } = { key: [], rates: buildRates([]) };
/** 今の単価表。単価のページが変わっていなければ、前と同じ物を返す */
export function ratesOf(pages: Iterable<Page>, skipFolder = ""): Rates {
  const key: Sheet[] = [];
  for (const p of pages) {
    if (!isRatePage(p.title) || p.folder === skipFolder) continue;
    let s = cache.get(p);
    if (!s) cache.set(p, (s = readSheet(p)));
    key.push(s);
  }
  // 単価表が2つある時に、開くたびに使う方が変わらないようにする
  key.sort((a, b) => (a.pageId < b.pageId ? -1 : 1));
  if (key.length !== last.key.length || key.some((k, i) => k !== last.key[i])) last = { key, rates: buildRates(key) };
  return last.rates;
}

/** 工数1（unit あたり）を人日にする */
export const daysIn = (unit: Unit, r: Pick<Rates, "monthDays" | "dayHours">) => (unit === "人月" ? r.monthDays : unit === "人時" ? 1 / r.dayHours : 1);

/**
 * 担当の、工数1（unit あたり）の円。standard は、ランクが決まっていないので標準単価を使った印。
 * 担当が2人以上の行は、だれの工数か分からないので null
 */
export function rateFor(who: string, unit: Unit, r: Rates): { yen: number; standard: boolean } | null {
  const key = personKey(who);
  // 「佐藤」と書いてあれば、佐藤太郎さんとみなす（1人だけの時）
  const person = r.people.get(key) ?? (key ? r.people.get(personKey(fullName(key, r.people.keys()))) : undefined);
  if (!person && /[、,，・/／&＆\n]|<br/i.test(who.trim())) return null;
  const ranked = person && (person.own ?? r.ranks.get(rankKey(person.rank)));
  const price = ranked ?? r.ranks.get(STANDARD);
  return price ? { yen: (price.yen / daysIn(price.per, r)) * daysIn(unit, r), standard: !ranked } : null;
}

/** 単価表のひな形。金額は例 */
export const RATE_TABLES = `| ランク | 単価(円/人月) |
| --- | ---: |
| 標準単価 | 1,000,000 |
| A | 1,200,000 |
| B | 1,000,000 |
| C | 800,000 |

| 名前 | ランク | 個別の単価(円/人月) |
| --- | --- | ---: |
|  |  |  |

- 1人月：20人日
- 1人日：7時間`;
