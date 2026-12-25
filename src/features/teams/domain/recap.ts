import type { Page } from "../../../../shared/types";
import { dayKey } from "../../../note/calendar";
import { LABEL } from "../../../note/nextPage";
import { fold } from "../../../../shared/normalize";
import { mentionText, sameName } from "../../../../shared/people";
import { MINUTES_FOLDER } from "../../../note/workspace";
import { isTaskHead } from "../../copilot/domain/minutes";
import { bareHeading, HEADING, kindOf } from "../../decisions/domain/decisions";

/**
 * Teams の会議の要約（「メールで共有」の下書きなど）を貼ると、議事録ページにする。
 * 要約の書式は Microsoft の都合で変わるので、分かる見出しだけを仕分け、残りは落とさずに「要約」へ入れる。
 * できる形は、サーバーの自動取り込み（server/m365/meetings.ts）とそろえる。
 */

export type Recap = {
  /** 読み取れなければ空 */
  name: string;
  /** YYYY-MM-DD。読み取れなければ空 */
  day: string;
  /** 「10:00〜10:30」 */
  time: string;
  attendees: string;
  summary: string;
  decided: string[];
  open: string[];
  tasks: string[];
};

const NOTES_HEAD = /^(?:(?:会議|ミーティング)の?)?(?:AI\s*)?(?:メモ|ノート|要約|まとめ|概要|議事録|(?:meeting |AI )?(?:notes|summary|recap))$/i;
const BULLET = /^(\s*)(?:[-*+•◦●○]\s+|\d+[.)．]\s+|・\s*)(?:\[[ xX]\]\s*)?(\S.*)$/;
const NO_TASKS = /(?:ありません|見つかりません|特になし|^なし)[。.]?$|^(?:none|no (?:follow-?up |action )?(?:tasks|items)\b.*)$/i;
/** 「AI で生成された内容は誤っていることがあります」という断り書き */
const NOTICE = /^(?=.{0,120}$)(?=.*AI)(?=.*(?:生成|generated))(?=.*(?:正しくない|誤り|誤って|間違|不正確|incorrect|mistakes|inaccura))(?=.*(?:可能性|場合|ことがあ|\bmay\b|\bmight\b|\bcan\b)).*$/i;

const FIELD = /^[\s*#>-]*(件名|題名|会議名|subject|title|日時|開催日時?|日付|date|when|参加者?|出席者?|attendees|participants)\**\s*[:：]\s*\**\s*(\S.*?)\**\s*$/i;
const PREFIX = /^(?:(?:re|fwd?|転送|返信)\s*[:：]\s*|(?:会議の?|ミーティングの?|meeting )(?:要約|まとめ|メモ|summary|recap|notes)\s*(?:[:：-]|for\b)\s*)+/i;
const DAY = /(20\d\d)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/;
const TIME = /(?<!\d)(\d{1,2}:\d\d)\s*(?:[-–—〜～~]|から|to)\s*(\d{1,2}:\d\d)(?!\d)/;

const dayIn = (text: string) => {
  const [, y, m = "", d = ""] = DAY.exec(text) ?? [];
  if (!y) return "";
  const at = new Date(+y, +m - 1, +d);
  return at.getMonth() === +m - 1 && at.getDate() === +d ? dayKey(at) : "";
};
const timeIn = (text: string) => {
  const [, from, to] = TIME.exec(text) ?? [];
  // 「午後1:00」を 1:00 と書かないよう、12時間制の時刻は読まない
  return from && to && !/午前|午後|[ap]\.?m\b/i.test(text) ? `${from}〜${to}` : "";
};

/** 題名の終わりの日付を外した、会議の名前。「開発定例 2026-12-18」「開発定例 12/18（金）」→「開発定例」 */
export const meetingName = (title: string) => title.replace(/[\s_]*[（(]?(?:20\d\d\s*[-/.年]\s*)?\d{1,2}\s*[-/.月]\s*\d{1,2}日?[）)]?\s*(?:[（(][日月火水木金土][）)])?\s*$/, "").trim();

type Part = "summary" | "decided" | "open" | "tasks";
function partOf(heading: string): Part | "notes" | null {
  if (isTaskHead(heading)) return "tasks";
  return kindOf(heading) ?? (NOTES_HEAD.test(bareHeading(heading)) ? "notes" : null);
}

/** 貼った要約を読み取る。people はこのアプリで名前の分かる人 */
export function readRecap(text: string, people: string[]): Recap {
  const out: Recap = { name: "", day: "", time: "", attendees: "", summary: "", decided: [], open: [], tasks: [] };
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => !NOTICE.test(l.trim()));
  const parts: Record<Part, string[]> = { summary: [], decided: [], open: [], tasks: [] };
  let part: Part = "summary";
  /** 会議名・日時・参加者を書いた、はじめの所。本文が始まったら終わる */
  let top = true;
  /** 「田中：」の下にその人の宿題が並ぶ時の、担当 */
  let owner = "";

  for (const line of lines) {
    const field = top ? FIELD.exec(line) : null;
    if (field && takeField(out, field[1] ?? "", field[2] ?? "")) continue;
    const heading = HEADING.exec(line);
    const bullet = heading ? null : BULLET.exec(line);
    const found = bullet || !line.trim() ? null : partOf(heading?.[2] ?? line);
    if (found) {
      part = found === "notes" ? "summary" : found;
      owner = "";
      top = false;
      continue;
    }
    if (heading) {
      const name = heading[2] ?? "";
      if (top && !out.name) {
        takeField(out, "件名", name);
        continue;
      }
      part = "summary";
      owner = "";
      parts.summary.push("", `### ${name}`, "");
      top = false;
      continue;
    }
    if (part !== "summary" && !bullet && LABEL.test(line)) {
      const who = bareHeading(line);
      const known = part === "tasks" ? people.find((p) => sameName(p, who)) : undefined;
      if (known) {
        owner = known;
        continue;
      }
      part = "summary";
      owner = "";
    }
    if (line.trim()) top = false;
    parts[part].push(owner && bullet && !bullet[1] ? `${line.trimEnd()}（${owner}）` : line);
  }

  out.summary = parts.summary.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  out.decided = items(parts.decided);
  out.open = items(parts.open);
  out.tasks = items(parts.tasks, (t) => `[ ] ${splitOwners(t, people)}`);
  return out;
}

/** はじめの「件名：」などの行を覚える。読めない日付などは false（本文に残す） */
function takeField(out: Recap, label: string, value: string): boolean {
  if (/^(?:日|開催|date|when)/i.test(label)) {
    const day = dayIn(value);
    if (!day || out.day) return false;
    out.day = day;
    out.time = timeIn(value);
    // 午前・午後の付いた時刻は、書いてあるまま本文に残す
    return !!out.time || !/\d:\d\d/.test(value);
  }
  if (/^(?:参加|出席|attend|partici)/i.test(label)) {
    if (out.attendees) return false;
    out.attendees = value;
    return true;
  }
  if (out.name) return false;
  const name = value.replace(PREFIX, "").trim();
  out.day ||= dayIn(name);
  out.name = meetingName(name);
  return true;
}

/** 箇条書きの項目。字下げした行は、上の項目の下に付ける。箇条書きが無ければ1行を1項目とみなす */
function items(lines: string[], mark = (text: string) => text): string[] {
  const some = lines.filter((l) => l.trim());
  const listed = some.some((l) => BULLET.test(l));
  const base = Math.min(...some.flatMap((l) => BULLET.exec(l)?.[1]?.length ?? []));
  const out: string[] = [];
  for (const line of some) {
    const m = BULLET.exec(line);
    const text = (m?.[2] ?? line).trim();
    if (NO_TASKS.test(text)) continue;
    const child = listed && out.length > 0 && (m ? (m[1] ?? "").length > base : true);
    out.push(child ? `  ${m ? "- " : ""}${text}` : `- ${mark(text)}`);
  }
  return out;
}

/** 担当が「（田中、佐藤）」と2人以上なら、それぞれの「やること」に載るように @名前 にする */
function splitOwners(text: string, people: string[]): string {
  const m = /\s*[（(]([^（()）]+)[)）]\s*[。.]?$/.exec(text);
  const names = m?.[1]?.split(/\s*[、,，／/&]\s*|\s+and\s+/) ?? [];
  const known = names.flatMap((n) => people.find((p) => sameName(p, n)) ?? []);
  return m && names.length > 1 && known.length === names.length ? `${text.slice(0, m.index)} ${known.map(mentionText).join(" ")}` : text;
}

/** ページの本文 */
export function recapBody(r: Recap, day: string): string {
  const section = (name: string, text: string) => (text ? [`## ${name}`, "", text, ""] : []);
  return [
    "---",
    "type: 議事録",
    "---",
    "",
    `日時：${[day, r.time].filter(Boolean).join(" ")}`,
    ...(r.attendees ? [`参加：${r.attendees}`] : []),
    "",
    ...section("要約", r.summary),
    ...section("決定事項", r.decided.join("\n")),
    ...section("未決事項", r.open.join("\n")),
    ...section("宿題", r.tasks.join("\n")),
  ].join("\n");
}

/** 同じ会議の前回のページ（題名の日付だけが違う物のうち、一番新しい物） */
export function lastMeeting(pages: Iterable<Page>, name: string): Page | null {
  const key = fold(name.trim());
  let last: Page | null = null;
  if (key) for (const p of pages) if (p.title !== meetingName(p.title) && fold(meetingName(p.title)) === key && (!last || p.createdAt > last.createdAt)) last = p;
  return last;
}

/** 定例をまとめるワークスペース。名前の「/」は入れ子の区切りになるので置き換える */
export const seriesFolder = (name: string) => `${MINUTES_FOLDER}/${name.trim().replaceAll("/", "／")}`;
