import { fenceScanner } from "../../shared/fence";
import { stampOf } from "./newNote";

/**
 * 「次回のページを作る」の題名と本文。題名と日時を今日に直し、見出し・参加者・リンクなど毎回同じ所と、
 * 終わっていないやることだけを引き継ぐ。前回のページは変えない。
 */

const WEEK = "日月火水木金土";
const NEXT = "（次回）";
/** 前後に数字や / - が続くもの（版番号や分数の列）は日付とみなさない */
const MONTH_DAY = /(?<![\d./-])()()(\d{1,2})([/月])(\d{1,2})(日?)(?![\d/-])/; // 12/24、12月24日
const FORMS = [
  /(?<![\d./-])(20\d\d)([-/.年])(\d{1,2})([-/.月])(\d{1,2})(日?)(?![\d/-])/, // 2026-12-24、2026年12月24日
  /(?<!\d)(20\d\d)()(\d\d)()(\d\d)()(?!\d)/, // 20261224
  MONTH_DAY,
  /(?<![\d./-])(20\d\d)([-/年])(\d{1,2})(月?)()()(?![\d/-])/, // 2026-12、2026年12月
  /(?<!\d)()()(\d{1,2})(月)()()/, // 12月
];
const WEEKDAY = /^(\s*[（(])[日月火水木金土](?=[)）])/;

/** 「フェーズ2/3」のように、月/日ではなく何分の何かを表す時の前の言葉 */
const PART_BEFORE = /(?:フェーズ|フェイズ|phase|ステップ|step|パート|part|ステージ|stage|第)\s*$/i;
/** 「3/4 完了」。日付のこともある（「12/24 完了報告会」）ので、日付として遠い時だけ外す */
const PART_AFTER = /^(?:\s*(?:完了|済)|(?:版|枚|人|名|件|個|冊|巻|ページ)(?!\p{sc=Han}))/u;
const FAR_DAYS = 31;
const DAY = 86400_000;

/** 年の無い「月/日」は分数のこともある。違うものを除き、残りが複数なら near（前回のページを作った日）に一番近いもの */
function pickDay(form: RegExp, text: string, near: Date): RegExpExecArray | null {
  let best: { m: RegExpExecArray; far: number } | null = null;
  for (const m of text.matchAll(new RegExp(form, "g"))) {
    const [all, , , month = "", sep, day = ""] = m;
    if (+month < 1 || +month > 12 || +day < 1 || +day > 31) continue;
    const far = Math.min(...[-1, 0, 1].map((y) => Math.abs(+new Date(near.getFullYear() + y, +month - 1, +day) - +near) / DAY));
    const after = text.slice(m.index + all.length);
    if (sep === "/" && (PART_BEFORE.test(text.slice(0, m.index)) || /^[期章](?!\p{sc=Han})/u.test(after) || (far > FAR_DAYS && PART_AFTER.test(after)))) continue;
    if (!best || far < best.far) best = { m, far };
  }
  return best && best.m;
}

/** 文字の中の日付を、書き方はそのままに今日にする。日付が無ければ null */
function withToday(text: string, now: Date, near = now): string | null {
  for (const form of FORMS) {
    const m = form === MONTH_DAY ? pickDay(form, text, near) : form.exec(text);
    if (!m) continue;
    const [all, y = "", sep1 = "", month = "", sep2 = "", day = "", end = ""] = m;
    if (+month < 1 || +month > 12 || (day && (+day < 1 || +day > 31))) continue;
    // 1桁の月日に 0 を付けるのは、元がそう書いてある時だけ
    const padded = month.startsWith("0") || day.startsWith("0") || (!!y && sep1 !== "年" && month.length === 2 && day.length !== 1);
    const two = (n: number) => String(n).padStart(padded ? 2 : 1, "0");
    const date = (y && now.getFullYear()) + sep1 + two(now.getMonth() + 1) + sep2 + (day && two(now.getDate())) + end;
    const rest = text.slice(m.index + all.length).replace(WEEKDAY, (_, open: string) => open + WEEK.charAt(now.getDay()));
    return text.slice(0, m.index) + date + rest;
  }
  return null;
}

/** made は前回のページを作った日 */
export function nextTitle(title: string, now = new Date(), made = now): string {
  const base = title.endsWith(NEXT) ? title.slice(0, -NEXT.length) : title;
  const dated = withToday(base, now, made);
  // 「第13回」は1つ進める
  const next = (dated ?? base).replace(/\d+(?=回)/, (n) => String(+n + 1).padStart(n.length, "0"));
  if (dated === null && next === base) return `${base} ${stampOf(now).slice(0, 10)}`.trim();
  // 会議の直後に作ると、日付が前回と同じになる
  return next === base ? base + NEXT : next;
}

const HEADING = /^\s{0,3}#{1,6}\s+(.*)$/;
/** 「議題：」「■決定事項」「**議事**」のように、見出しの代わりに置いた行 */
export const LABEL = /^\s{0,3}(?:[■●◆【]\s*[^。]{1,20}】?|\*\*[^*。]{1,20}\*\*[:：]?|[^\s\-*+|>#。、:：][^。、:：]{0,14}[:：])\s*$/;
/** 毎回同じことを書く所。中身を残す */
const SAME = /参加|出席|欠席|メンバー|体制|役割|日時|日程|場所|会場|URL|リンク|資料|目的|概要|前提|ルール|進め方|課題|宿題|懸案|未決|積み残し|継続|残件|TODO|やること/i;
/** 「参加者：佐藤、田中」のように、名前と中身を1行に書いた所 */
const KEYED = /^[\s\-*+]*([^\s\-*+：:][^：:]{0,12})[：:]\**\s*\S/;
const DATE_LINE = /^[\s\-*+|>]*(?:開催|会議|実施)?(?:日時|日付|日程|開催日|実施日|会議日)/;
/** 「次回：1/7 14:00」。前回のページに書いた「次回」は今日のことなので、日付を空けて書き直してもらう */
const NEXT_LINE = /^([\s\-*+>]*\**次回(?:の)?(?:開催|会議|打ち合わせ|打合せ|定例|予定|日時|日程|日)*\**[：:]\**)\s*(?=.*\d)\S.*$/;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s)?/;
const TOGGLE = /^\s*<\/?(?:details|summary)\b/i;
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

export function nextBody(body: string, now = new Date()): string {
  const lines = body.split("\n");
  const start = metaLines(lines);
  const keep: boolean[] = [];
  /** 今の行を含む箇条書きの項目（外側から順に） */
  let items: { at: number; indent: number; open: boolean; done: boolean }[] = [];
  let same = true;
  let table = 0;
  const inFence = fenceScanner();

  for (const [i, line] of lines.entries()) {
    if (i < start) continue;
    const fenced = inFence(line);
    const heading = fenced ? null : HEADING.exec(line);
    if (heading || (!fenced && LABEL.test(line))) {
      same = SAME.test(heading?.[1] ?? line);
      items = [];
      table = 0;
      keep[i] = true;
      continue;
    }
    const indent = line.length - line.trimStart().length;
    const item = fenced ? null : ITEM.exec(line);
    // 字下げの無い行で箇条書きは終わる。空行は続きのこともある
    if (item || (line.trim() && !indent)) items = items.filter((x) => item && x.indent < indent);
    if (item) items.push({ at: i, indent, open: item[2] === " ", done: !!item[2]?.trim() });
    // 一番内側のチェックで決める。終わっていないチェックの下のメモは残し、終わった項目は下のメモごと落とす
    const check = items.filter((x) => x.open || x.done).at(-1);
    keep[i] = check ? check.open : same || (!fenced && SAME.test(KEYED.exec(line)?.[1] ?? ""));
    // 終わっていない項目を包む親は残す
    if (item?.[2] === " ") for (const x of items) keep[x.at] = true;
    // 毎回変わる表は、見出しと空の1行だけにする
    table = !fenced && /^\s*\|/.test(line) ? table + 1 : 0;
    if (!keep[i] && table && table < 4) {
      keep[i] = true;
      if (table === 3) lines[i] = line.replace(/\\\||[^|\n]/g, (c) => (c === "\\|" ? "  " : " "));
    }
    if (!keep[i] && (!line.trim() || (!fenced && TOGGLE.test(line)))) keep[i] = true;
  }

  const out: string[] = lines.slice(0, start);
  let stamped = false;
  for (const [i, raw] of lines.entries()) {
    if (!keep[i]) continue;
    let line = raw;
    if (line.trim() && !stamped) {
      stamped = true;
      if (STAMP.test(line.trim())) line = stampOf(now);
    }
    if (DATE_LINE.test(line)) line = withToday(line, now) ?? line;
    line = line.replace(NEXT_LINE, "$1");
    // 中身を落とした所の空行は1つにまとめる
    if (!line.trim() && i > start && !out.at(-1)?.trim() && (!keep[i - 1] || lines[i - 1]?.trim())) continue;
    out.push(line);
  }
  return out.join("\n");
}

/** 先頭のメタデータ（---）の行数。中の「status:」などを見出しと取り違えないよう、そのまま引き継ぐ */
function metaLines(lines: string[]) {
  if (lines[0] !== "---") return 0;
  return lines.indexOf("---", 1) + 1;
}
