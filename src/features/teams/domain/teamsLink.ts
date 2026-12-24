import type { Page } from "../../../../shared/types";
import { fenceScanner } from "../../../note/fence";
import { labelOf } from "../../../note/pasteUrl";
import { plainText } from "../../tasks/domain/tasks";
import { isUnder } from "../../../note/workspace";

/**
 * 【実験】Teams のリンクから、話した場所の種類と日時を読み取る。Microsoft には問い合わせない。
 * 種類はチャットの ID の形、日時はメッセージの ID（送信時刻のミリ秒）から分かる。
 */
export type TeamsPlace = {
  url: string;
  /** 同じ場所・同じメッセージなら同じ値 */
  key: string;
  message: boolean;
  /** 「会議チャット」「開発 / 一般」など */
  where: string;
  /** 送信時刻。リンクから分からなければ null */
  at: number | null;
};

const HOST = /^(?:[^/]+\.)?teams\.(?:microsoft\.com|live\.com|cloud\.microsoft)$/;
/** 本文の中の URL。リンクの閉じかっこや引用符の手前まで */
const URLS = /https?:\/\/[^\s()<>"'`|]+/g;

/** これより前の数字は、送信時刻ではない（Teams の公開より前） */
const FIRST = Date.UTC(2016, 0, 1);
const sentAt = (s: string | null | undefined) => {
  const t = s && /^\d{13}$/.test(s) ? Number(s) : 0;
  return t >= FIRST && t < Date.now() + 86400_000 ? t : null;
};

function chatKind(thread: string, channel: boolean) {
  if (/^19:meeting_/i.test(thread)) return "会議チャット";
  if (/@unq\.gbl\.spaces$/i.test(thread)) return "個別チャット";
  if (/^48:notes$/i.test(thread)) return "自分用のチャット";
  if (channel || /@thread\.(?:tacv2|skype)$/i.test(thread)) return "チャネル";
  if (/@thread\.v2$/i.test(thread)) return "グループチャット";
  return "";
}

/** 会話の場所を指す Teams のリンクだけを読む。録画やアプリなど、ほかのリンクは null */
export function teamsPlace(url: string): TeamsPlace | null {
  let u: URL;
  let parts: string[];
  try {
    u = new URL(url);
    if (!HOST.test(u.hostname)) return null;
    parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const q = u.searchParams;
  if (parts[0] === "meet" && parts[1]) return { url, key: `meet/${parts[1]}`, message: false, where: "会議", at: null };
  const [l, kind, thread, id] = parts;
  if (l !== "l" || !thread) return null;
  const channelName = labelOf([q.get("teamName"), q.get("channelName") ?? (kind === "channel" ? id : null)].filter(Boolean).join(" / "));
  if (kind === "message" && id)
    return { url, key: `${thread}/${id}`, message: true, where: channelName || chatKind(thread, q.has("groupId")) || "メッセージ", at: sentAt(q.get("createdTime")) ?? sentAt(id) };
  if (kind === "meetup-join") return { url, key: thread, message: false, where: "会議", at: null };
  if (kind === "channel") return { url, key: thread, message: false, where: channelName || "チャネル", at: null };
  // 「0」は、相手を users= で指すリンク
  if (kind === "chat") return { url, key: thread === "0" ? `users/${q.get("users") ?? ""}` : thread, message: false, where: chatKind(thread, false) || "チャット", at: null };
  return null;
}

export function dateTime(at: number) {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 本文に置くリンクの表示名。「Teams 会議チャット 2026-12-24 15:30」 */
export const placeLabel = (p: TeamsPlace) => ["Teams", p.where, p.at !== null && dateTime(p.at)].filter(Boolean).join(" ");

const QUOTE = /^\s*>\s?/;
const quoted = (text: string) =>
  text
    .split("\n")
    .map((l) => (l.trim() ? `> ${l}` : ">"))
    .join("\n");
/** 控えの見出しの行（リンクだけの引用の行）か */
export const isNoteHead = (line: string) => QUOTE.test(line) && /^\[[^\]]*\]\([^)]*\)$/.test(line.replace(QUOTE, "").trim()) && !!line.match(URLS)?.some((u) => teamsPlace(u)?.message);
/** Teams でまとめて選んでコピーすると付く「[15:30] 佐藤」は、[ ] がリンクに見えるので外す */
export const quoteBody = (text: string) =>
  quoted(
    text
      .replace(/\r\n?/g, "\n")
      .replace(/^(?:[ \t]*\n)+|\s+$/g, "")
      .replace(/^\[([^\]\n]{0,24}\d{1,2}:\d\d[^\]\n]{0,6})\](?=\s)/gm, "$1"),
  );

/**
 * 貼った文字の最初か最後の行がメッセージのリンクなら、リンクと残りの本文に分ける。
 * ほかにも Teams のリンクがある文章は、控えではないので null
 */
export function splitMessage(text: string): { place: TeamsPlace; rest: string } | null {
  const t = text.trim();
  const lines = t.split(/\r\n?|\n/);
  if ((t.match(URLS) ?? []).filter((u) => teamsPlace(u)).length !== 1) return null;
  for (const i of [0, lines.length - 1]) {
    const line = (lines[i] ?? "").trim().replace(/^<(.*)>$/, "$1");
    const place = /^https?:\/\/\S+$/.test(line) ? teamsPlace(line) : null;
    if (place?.message) return { place, rest: lines.filter((_, n) => n !== i).join("\n").trim() };
  }
  return null;
}

export type Talk = TeamsPlace & { page: Page; text: string };

function parseTalks(page: Page): Talk[] {
  if (!/\/\/[^/\s]*teams\./.test(page.body)) return [];
  const out: Talk[] = [];
  const lines = page.body.split("\n");
  const inFence = fenceScanner();
  lines.forEach((raw, i) => {
    if (inFence(raw) || !raw.includes("teams.")) return;
    for (const url of raw.match(URLS) ?? []) {
      const place = teamsPlace(url);
      if (!place) continue;
      let text = "";
      if (isNoteHead(raw)) {
        // 控え: 見出しの下の、引用の中身
        for (const line of lines.slice(i + 1)) {
          if (!QUOTE.test(line) || isNoteHead(line) || text.length >= 120) break;
          text += ` ${plainText(line.replace(QUOTE, ""))}`;
        }
      } else {
        text = plainText(raw.replaceAll(url, "")).replace(/^(?:[-*+>#]\s+)+(?:\[[ xX]\]\s+)?/, "");
      }
      text = text.trim();
      // 自動で付いた名前だけの行は、場所の名前と同じことしか言っていない
      if (/^Teams (?:会議|の会議|のメッセージ|のチャット|のチャネル)$/.test(text) || text === placeLabel(place)) text = "";
      out.push({ ...place, page, text: text.slice(0, 120) });
    }
  });
  return out;
}

// ページは変わるたびに新しいオブジェクトになるので、変わったページだけ読み直せば済む
const cache = new WeakMap<Page, Talk[]>();
function talksOf(page: Page) {
  let t = cache.get(page);
  if (!t) cache.set(page, (t = parseTalks(page)));
  return t;
}

/** ワークスペース（配下も含む）のページにある Teams の会話。新しい順、日時の分からないものは後ろ。同じ会話は1つにまとめる */
export function talksIn(pages: Iterable<Page>, folder: string): Talk[] {
  const found = new Map<string, Talk>();
  for (const p of pages) {
    if (!isUnder(p.folder, folder)) continue;
    for (const t of talksOf(p)) {
      const had = found.get(t.key);
      // 中身の書いてある方、同じなら最近のページの方を出す
      if (!had || Number(!!t.text) - Number(!!had.text) > 0 || (!!t.text === !!had.text && p.updatedAt > had.page.updatedAt)) found.set(t.key, t);
    }
  }
  return [...found.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || b.page.updatedAt - a.page.updatedAt);
}
