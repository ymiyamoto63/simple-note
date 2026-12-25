import { dueLabel } from "../../../../shared/due";
import { dayOff } from "../../../../shared/holiday";
import { type EvmRow, isMoneyIssue, ISSUE_TEXT, type Issue, levelOf, type Logged, metrics, type Metrics, round2, type Sums } from "../domain/evm";

/** 工数管理表の上に出す指標の帯と、表の右に足す計算の列。数字を作る計算は domain/evm.ts */

const tag = (name: string, cls: string, text = "") => {
  const e = document.createElement(name);
  if (cls) e.className = cls;
  e.textContent = text;
  return e;
};
const num = (n: number, digits: number) => (Math.abs(n) < 0.5 / 10 ** digits ? 0 : n).toLocaleString("ja-JP", { maximumFractionDigits: digits });
/** 工数はそのまま、金額は万円で、小数1桁まで */
export const amount = (n: number | null, money: boolean) => (n === null ? "—" : num(money ? n / 10_000 : n, 1));
const ratio = (n: number | null) => (n === null ? "—" : n.toFixed(2));

type Key = "spi" | "cpi" | "sv" | "cv" | "eac" | "vac" | "bac" | "pv" | "ev" | "ac" | "etc" | "tcpi";
const LABEL: Record<Key, [name: string, title: string]> = {
  spi: ["進み具合", "EV ÷ PV。1 より小さいと、計画より遅れている"],
  cpi: ["工数の効率", "EV ÷ AC。1 より小さいと、進んだ分より多くかかっている"],
  sv: ["進み・遅れ", "EV − PV。マイナスは遅れ"],
  cv: ["余り・超過", "EV − AC。マイナスは超過"],
  eac: ["完成時の見込み", "BAC ÷ CPI。今のペースで続けた時の総量"],
  vac: ["完成時の差", "BAC − EAC。マイナスは計画を超える見込み"],
  bac: ["計画の合計", "計画工数の合計"],
  pv: ["計画では", "基準日までに終わっているはずの分。営業日で等分"],
  ev: ["終わった分", "計画工数 × 進捗"],
  ac: ["かかった分", "実績工数の合計"],
  etc: ["残りの見込み", "EAC − AC"],
  tcpi: ["必要な効率", "(BAC − EV) ÷ (BAC − AC)。計画内に収めるために、この先必要な効率"],
};
const MAIN: Key[] = ["spi", "cpi", "sv", "cv", "eac", "vac"];
const MORE: Key[] = ["bac", "pv", "ev", "ac", "etc", "tcpi"];
const isRatio = (k: Key) => k === "spi" || k === "cpi" || k === "tcpi";

/** SPI・CPI の印。色だけに頼らない */
function indexCell(e: HTMLElement, n: number | null) {
  const level = levelOf(n);
  e.textContent = ratio(n);
  if (!level) return;
  e.classList.add(`is-${level}`);
  e.prepend(level === "bad" ? "▼ " : "△ ");
}

function tile(k: Key, m: Metrics, money: boolean) {
  const box = tag("div", "cm-evm-tile");
  const [name, title] = LABEL[k];
  box.title = `${k.toUpperCase()}：${title}`;
  const value = tag("b", "");
  if (k === "spi" || k === "cpi") indexCell(value, m[k]);
  else {
    value.textContent = isRatio(k) ? ratio(m[k]) : amount(m[k], money);
    if (["sv", "cv", "vac"].includes(k) && round2(m[k] ?? 0) < 0) value.classList.add("is-minus");
  }
  box.append(tag("span", "cm-evm-key", k.toUpperCase()), value, tag("small", "", name));
  return box;
}

export type Band = {
  basis: Date;
  basisBad: boolean;
  mixed: boolean;
  unit: string;
  money: boolean;
  /** 単価表があるか */
  priced: boolean;
  detail: boolean;
  filtered: boolean;
  /** 本文に記録を書けるか */
  canRecord: boolean;
  rows: EvmRow[];
  total: Sums;
  /** 実績表にあるのに、作業が見つからない時間 */
  lost: { label: string; hours: number }[];
  /** 実績表に読めない行のある人 */
  unread: string[];
};
/** セルに出す、だれが何時間かけたか */
export const loggedText = (list: Logged[]) => (list.length ? `${list.map((x) => `${x.who} ${num(x.hours, 2)}時間`).join("、")}（各人の実績表の合計）` : "基準日までの入力はありません");
export type BandAction = "effort" | "money" | "detail" | "record" | "log";

export function drawBand(b: Band, act: (a: BandAction) => void): HTMLElement {
  const root = tag("div", "cm-evm");
  const button = (label: string, a: BandAction, title = "") => {
    const e = tag("button", "", label) as HTMLButtonElement;
    e.type = "button";
    e.title = title;
    e.onclick = () => act(a);
    return e;
  };
  const head = tag("div", "cm-evm-head");
  const off = dayOff(b.basis);
  const day = tag("span", "", `基準日 ${dueLabel(b.basis, new Date(b.basis.getFullYear(), 0, 1)).split(" ")[0]}`);
  day.title = `この日の終わりまでで計算${off ? `（${off}）` : ""}。表の上に「基準日：2026-12-25」のように書くと変えられます。書かなければ今日`;
  const seg = tag("div", "seg");
  const [effort, money] = [button("工数", "effort"), button("金額", "money", "担当の単価を掛けて、金額で見る")];
  for (const [e, on] of [[effort, !b.money], [money, b.money]] as const) {
    e.classList.toggle("is-on", on);
    e.setAttribute("aria-pressed", String(on));
  }
  seg.append(effort, money);
  head.append(day, tag("span", "cm-evm-unit", `単位：${b.money ? "万円" : b.unit}`));
  if (b.filtered) head.append(tag("span", "cm-evm-filtered", "絞り込み中の行だけ"));
  head.append(tag("span", "cm-evm-space"), seg, button(b.detail ? "閉じる" : "詳しく", "detail"));
  head.append(button("自分の実績を入れる", "log", "週ごと・作業ごとに、かけた時間を入れる。実績工数は全員の合計になる"));
  if (b.canRecord) {
    const record = button("この時点を記録", "record", "今の PV・EV・AC を、下の「推移の記録」の表に1行足す（絞り込みに関係なく全体を記録）");
    record.dataset.record = "";
    head.append(record);
  }
  root.append(head);

  if (b.money && !b.priced) {
    root.append(tag("p", "cm-evm-empty", "単価表がありません。題名が「単価表」で終わるページに、ランクと単価、名前とランクの表を書くと金額が出ます。ひな形は、空のページの「開発文書…」にあります。"));
    return root;
  }
  const m = metrics(b.total);
  const tiles = tag("div", "cm-evm-tiles");
  tiles.append(...[...MAIN, ...(b.detail ? MORE : [])].map((k) => tile(k, m, b.money)));
  root.append(tiles);

  const notes: [text: string, rows: string[]][] = [];
  if (b.basisBad) notes.push(["基準日を日付として読めないので、今日で計算しています", []]);
  if (b.mixed) notes.push([`計画工数と実績工数の単位が違います（どちらも${b.unit}として計算）`, []]);
  for (const issue of Object.keys(ISSUE_TEXT) as Issue[]) {
    if (isMoneyIssue(issue) && !b.money) continue;
    const names = b.rows.filter((r) => r.issues.includes(issue)).map((r) => r.name);
    if (names.length) notes.push([ISSUE_TEXT[issue], names]);
  }
  if (b.lost.length) notes.push(["作業の名前が変わって行き先の無い実績があり、合計に入れていません。「自分の実績を入れる」の画面で付け直せます", b.lost.map((x) => `${x.label} ${num(x.hours, 2)}時間`)]);
  if (b.unread.length) notes.push(["実績表に、週・工数管理表・作業・時間のどれかを読めない行があり、合計に入れていません", b.unread]);
  if (notes.length) {
    const list = tag("ul", "cm-evm-notes");
    for (const [text, names] of notes) list.append(tag("li", "", names.length ? `${text}：${names.slice(0, 3).join("、")}${names.length > 3 ? ` ほか${names.length - 3}行` : ""}` : text));
    root.append(list);
  }
  return root;
}

/** 表の右に足す列。横に送らずに見えるよう、一番見たい SPI・CPI を左に置く。金額の時は、表に無い計画と実績の金額も出す */
export const calcKeys = (money: boolean) => (money ? (["spi", "cpi", "bac", "ac", "pv", "ev", "sv", "cv"] as const) : (["spi", "cpi", "pv", "ev", "sv", "cv"] as const));

export function calcCells(s: Sums | null, money: boolean): HTMLElement[] {
  const m = s && metrics(s);
  return calcKeys(money).map((k) => {
    const td = tag("td", "is-calc");
    if (!m) td.textContent = "—";
    else if (k === "spi" || k === "cpi") indexCell(td, m[k]);
    else td.textContent = amount(m[k], money);
    return td;
  });
}
export const calcHeads = (money: boolean) =>
  calcKeys(money).map((k) => {
    const th = tag("th", "is-calc", k.toUpperCase());
    th.title = `${LABEL[k][0]}（${LABEL[k][1]}）。計算で出した列`;
    return th;
  });

/** CSV・Excel に足す列。金額は円のまま */
export const calcExportHeads = (money: boolean, unit: string) => calcKeys(money).map((k) => (isRatio(k) ? k.toUpperCase() : `${k.toUpperCase()}(${money ? "円" : unit})`));
export function calcExport(s: Sums | null, money: boolean): string[] {
  const m = s && metrics(s);
  return calcKeys(money).map((k) => {
    const v = m?.[k] ?? null;
    return v === null ? "" : String(money && !isRatio(k) ? Math.round(v) : round2(v));
  });
}
