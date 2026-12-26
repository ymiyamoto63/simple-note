import { type EvmRow, isHandIssue, isMoneyIssue, ISSUE_TEXT, type Issue, levelOf, type Logged, metrics, type Metrics, round2, type Sums } from "../domain/evm";
import type { Past } from "../domain/past";
import { isMoved, JUDGE_KEYS, type Judged, type Level } from "../domain/judge";
import { TERM_EXAMPLE_TEXT, TERM_GROUPS, TERM_INTRO, type TermKey, termName, termTitle } from "../domain/terms";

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

const MAIN: TermKey[] = ["spi", "cpi", "sv", "cv", "eac", "vac"];
const MORE: TermKey[] = ["bac", "pv", "ev", "ac", "etc", "tcpi"];
const isRatio = (k: TermKey) => k === "spi" || k === "cpi" || k === "tcpi";

/** SPI・CPI の印。色だけに頼らない */
function indexCell(e: HTMLElement, n: number | null) {
  const level = levelOf(n);
  e.textContent = ratio(n);
  if (!level) return;
  e.classList.add(`is-${level}`);
  e.prepend(level === "bad" ? "▼ " : "△ ");
}

function valueOf(k: TermKey, m: Metrics, money: boolean) {
  const value = tag("b", "");
  if (k === "spi" || k === "cpi") indexCell(value, m[k]);
  else {
    value.textContent = isRatio(k) ? ratio(m[k]) : amount(m[k], money);
    if (["sv", "cv", "vac"].includes(k) && round2(m[k] ?? 0) < 0) value.classList.add("is-minus");
  }
  return value;
}

/** 用語の説明集。m があれば、この表の今の値も並べる */
function drawTerms(m: Metrics | null, money: boolean) {
  const box = tag("section", "cm-evm-terms");
  box.setAttribute("aria-label", "用語の説明");
  box.append(tag("p", "", TERM_INTRO), tag("p", "", TERM_EXAMPLE_TEXT));
  for (const g of TERM_GROUPS) {
    const list = tag("dl", "");
    for (const t of g.terms) {
      const head = tag("dt", "");
      head.append(tag("b", "", t.key.toUpperCase()), tag("span", "", t.name));
      if (m) {
        const now = tag("span", "cm-evm-now", "この表 ");
        now.append(valueOf(t.key, m, money));
        head.append(now);
      }
      const body = tag("dd", "");
      body.append(tag("small", "", t.full), tag("div", "", `${t.mean}。${t.hint && `${t.hint}。`}`), tag("div", "cm-evm-calc", `${t.calc}（例：${t.example}）`));
      const item = tag("div", "");
      item.append(head, body);
      list.append(item);
    }
    box.append(tag("h4", "", g.name), list);
  }
  return box;
}

const COLOR: Record<Level, string> = { 青: "is-blue", 黄: "is-yellow", 赤: "is-red" };
const levelTag = (level: Level) => tag("span", `judge-level ${COLOR[level]}`, level);

function tile(k: TermKey, m: Metrics, money: boolean, judged: Judged | null) {
  const box = tag("div", "cm-evm-tile");
  box.title = `${k.toUpperCase()}：${termTitle(k)}`;
  const key = JUDGE_KEYS.find((x) => x === k);
  const v = key && judged?.items.get(key);
  const old = !!v && isMoved(key, v.value, m[key]);
  const value = valueOf(k, m, money);
  // 評価がある時は、数字の色と記号を出さない。Copilot の評価と違う色が並ぶと、どちらを見ればよいか分からない
  if (v && !old) {
    value.textContent = isRatio(k) ? ratio(m[k]) : amount(m[k], money);
    value.className = "";
  }
  box.append(tag("span", "cm-evm-key", k.toUpperCase()), value, tag("small", "", termName(k)));
  if (v) {
    const level = levelTag(v.level);
    level.classList.toggle("is-old", old);
    level.title = `Copilot の評価：${v.reason}`;
    box.append(level);
  }
  return box;
}

export type Band = {
  basis: Date;
  today: Date;
  basisBad: boolean;
  mixed: boolean;
  unit: string;
  money: boolean;
  /** 単価表があるか */
  priced: boolean;
  detail: boolean;
  /** 用語の説明を開いているか */
  terms: boolean;
  filtered: boolean;
  /** 本文に記録を書けるか */
  canRecord: boolean;
  rows: EvmRow[];
  total: Sums;
  /** 実績表にあるのに、作業が見つからない時間 */
  lost: { label: string; hours: number }[];
  /** 実績表に読めない行のある人 */
  unread: string[];
  /** 過ぎた基準日の時の、進捗の出どころ。missing は、その日の本文に見つからなかった作業 */
  past: { state: Past["state"]; missing: string[] } | null;
  /** 本文に残してある、Copilot の評価 */
  judged: Judged | null;
};
/** セルに出す、だれが何時間かけたか */
export const loggedText = (list: Logged[]) => (list.length ? `${list.map((x) => `${x.who} ${num(x.hours, 2)}時間`).join("、")}（各人の実績表の合計）` : "基準日までの入力はありません");
export type BandAction = "effort" | "money" | "detail" | "terms" | "record" | "log" | "today" | "clearUsed" | "clearUnused" | "toHours" | "judge";

/**
 * 基準日の入力欄。帯は数字が変わるたびに描き直すので、打っている途中で外れないよう、1つを使い続ける。
 * 選んだ日は見え方だけで、本文には書かない
 */
export function basisInput(pick: (day: Date) => void): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "date";
  input.min = "2000-01-01";
  input.max = "2999-12-31";
  input.setAttribute("aria-label", "基準日");
  input.onchange = () => {
    const [y, m, d] = input.value.split("-").map(Number);
    // キーで打っている途中（0002年など）は待つ
    if (input.validity.valid && y && m && d) pick(new Date(y, m - 1, d));
  };
  input.onkeydown = (e) => e.stopPropagation();
  return input;
}

/** 帯を next の中身に替える。基準日の入力欄だけは外さない */
export function updateBand(band: HTMLElement, next: HTMLElement) {
  const [head, newHead] = [band.firstElementChild, next.firstElementChild];
  if (!head || !newHead) return;
  while (head.childNodes.length > 1) head.lastChild?.remove();
  while (band.childNodes.length > 1) band.lastChild?.remove();
  head.append(...newHead.childNodes);
  newHead.remove();
  band.append(...next.childNodes);
}

const PAST_TEXT: Record<Past["state"], string> = {
  ok: "進捗と、手で書いた実績工数も、その日の値です（ページの履歴から）。計画の日付と工数は、今の表の値です",
  none: "まだこのページが無かった日なので、進捗は、今の表の値で計算しています",
  loading: "その日の進捗を取り出しています…（出ているのは、今の進捗での値です）",
  failed: "その日の進捗を取り出せなかったので、今の表の値で計算しています。つながったら、日付を選び直してください",
};

/** 総合の評価と、いつの評価か */
function drawJudged({ day, items }: Judged, m: Metrics) {
  const p = tag("p", "cm-evm-judged");
  const all = items.get("all");
  if (all) p.append(tag("b", "", "総合"), levelTag(all.level), tag("span", "", all.reason));
  const moved = JUDGE_KEYS.some((k) => isMoved(k, items.get(k)?.value ?? m[k], m[k]));
  p.append(tag("small", "", `${day.getFullYear()}/${day.getMonth() + 1}/${day.getDate()} 時点の Copilot の評価${moved ? "。その後に数字が変わったので、薄い色の評価は今の値と合わないことがあります" : ""}`));
  return p;
}

/** input が null なら、基準日の欄を除いて作る（updateBand で今の帯に入れる分） */
export function drawBand(b: Band, input: HTMLInputElement | null, act: (a: BandAction) => void): HTMLElement {
  const root = tag("div", "cm-evm");
  // is-extra は、狭い画面では「ほかの操作」を押すまで隠す
  const button = (label: string, a: BandAction, title = "", cls = "") => {
    const e = tag("button", cls, label) as HTMLButtonElement;
    e.type = "button";
    e.title = title;
    e.onclick = () => act(a);
    return e;
  };
  const head = tag("div", "cm-evm-head");
  if (input) {
    const day = tag("label", "cm-evm-basis", "基準日");
    day.title = "いつの時点で計算するか。好きな日付を選べます（見え方だけで、本文は変わりません）";
    day.append(input);
    head.append(day);
  }
  const isToday = +b.basis === +b.today;
  head.append(isToday ? tag("span", "", "（今日）") : button("今日に戻す", "today"));
  const seg = tag("div", "seg");
  const [effort, money] = [button("工数", "effort"), button("金額", "money", "担当の単価を掛けて、金額で見る")];
  for (const [e, on] of [[effort, !b.money], [money, b.money]] as const) {
    e.classList.toggle("is-on", on);
    e.setAttribute("aria-pressed", String(on));
  }
  seg.append(effort, money);
  head.append(tag("span", "cm-evm-unit", `単位：${b.money ? "万円" : b.unit}`));
  if (!b.money && b.unit !== "人時" && !b.mixed && b.canRecord) {
    const hours = button("人時に直す", "toHours", "計画工数と実績工数の値を時間に掛け直して、見出しも書き換える（推移の記録も一緒に）", "is-extra");
    hours.dataset.hours = "";
    head.append(hours);
  }
  if (b.filtered) head.append(tag("span", "cm-evm-filtered", "絞り込み中の行だけ"));
  head.append(tag("span", "cm-evm-space"), seg, button(b.detail ? "閉じる" : "詳しく", "detail", "", "is-extra"));
  const terms = button("用語", "terms", "用語の説明。SPI や EAC などの意味と計算のしかた", "is-extra");
  terms.setAttribute("aria-label", "用語の説明");
  terms.setAttribute("aria-expanded", String(b.terms));
  head.append(terms);
  head.append(button("自分の実績を入れる", "log", "週ごと・作業ごとに、かけた時間を入れる。実績工数は全員の合計になる"));
  if (b.canRecord) {
    const judge = button("Copilotで評価", "judge", "指標ごとに、青・黄・赤と理由を Copilot に付けてもらう（絞り込みに関係なく全体を評価）", "is-extra");
    judge.dataset.judge = "";
    head.append(judge);
    const record = button("この時点を記録", "record", "今の PV・EV・AC を、下の「推移の記録」の表に1行足す（絞り込みに関係なく全体を記録）", "is-extra");
    record.dataset.record = "";
    head.append(record);
  }
  const others = tag("button", "cm-evm-others", "ほかの操作") as HTMLButtonElement;
  others.type = "button";
  // 帯は描き直しで中身だけが替わるので、開いているかは残り続ける .cm-evm の側に付ける
  others.onclick = () => others.closest(".cm-evm")?.classList.toggle("is-all");
  head.append(others);
  root.append(head);

  if (b.money && !b.priced) {
    root.append(tag("p", "cm-evm-empty", "単価表がありません。題名が「単価表」で終わるページに、ランクと単価、名前とランクの表を書くと金額が出ます。ひな形は、空のページの「ほかのテンプレート…」にあります。"));
    if (b.terms) root.append(drawTerms(null, b.money));
    return root;
  }
  const m = metrics(b.total);
  // 評価は、全体の工数で付けた物
  const judged = b.money || b.filtered ? null : b.judged;
  const tiles = tag("div", "cm-evm-tiles");
  tiles.append(...[...MAIN, ...(b.detail ? MORE : [])].map((k) => tile(k, m, b.money, judged)));
  root.append(tiles);
  if (judged) root.append(drawJudged(judged, m));
  if (b.terms) root.append(drawTerms(m, b.money));

  const notes: [text: string, rows: string[], clear?: BandAction][] = [];
  const day = `${b.basis.getFullYear()}/${b.basis.getMonth() + 1}/${b.basis.getDate()}`;
  if (!isToday) notes.push([`PV と実績表の時間は、${day} までの分です。${b.past ? PAST_TEXT[b.past.state] : "進捗は、今の表の値です"}`, []]);
  if (b.past?.missing.length) notes.push([`${day} の本文に同じ名前の作業が無いので、今の進捗で計算しています`, b.past.missing]);
  if (b.basisBad) notes.push(["基準日を日付として読めないので、今日で計算しています", []]);
  if (b.mixed) notes.push([`計画工数と実績工数の単位が違います（どちらも${b.unit}として計算）`, []]);
  for (const issue of Object.keys(ISSUE_TEXT) as Issue[]) {
    if (isMoneyIssue(issue) && !b.money) continue;
    const names = b.rows.filter((r) => r.issues.includes(issue)).map((r) => r.name);
    if (names.length) notes.push([ISSUE_TEXT[issue], names, isHandIssue(issue) && b.canRecord && b.past?.state !== "ok" ? (issue === "handUsed" ? "clearUsed" : "clearUnused") : undefined]);
  }
  if (b.lost.length) notes.push(["作業の名前が変わって行き先の無い実績があり、合計に入れていません。「自分の実績を入れる」の画面で付け直せます", b.lost.map((x) => `${x.label} ${num(x.hours, 2)}時間`)]);
  if (b.unread.length) notes.push(["実績表に、週・工数管理表・作業・時間のどれかを読めない行があり、合計に入れていません", b.unread]);
  if (notes.length) {
    const list = tag("ul", "cm-evm-notes");
    for (const [text, names, clear] of notes) {
      const li = tag("li", "", names.length ? `${text}：${names.slice(0, 3).join("、")}${names.length > 3 ? ` ほか${names.length - 3}行` : ""}` : text);
      if (clear) {
        const e = button("手で書いた値を消す", clear, clear === "clearUsed" ? "消すと、実績工数は 0 になります（各人が入れると合計が出ます）" : "計算は変わりません");
        e.dataset.clear = clear;
        li.append(" ", e);
      }
      list.append(li);
    }
    root.append(list);
  }
  return root;
}

/** 表の右に足す列。横に送らずに見えるよう、一番見たい SPI・CPI を左に置く。金額の時は、表に無い計画と実績の金額も出す */
const calcKeys = (money: boolean) => (money ? (["spi", "cpi", "bac", "ac", "pv", "ev", "sv", "cv"] as const) : (["spi", "cpi", "pv", "ev", "sv", "cv"] as const));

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
    th.title = `${termName(k)}（${termTitle(k)}）。計算で出した列`;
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
