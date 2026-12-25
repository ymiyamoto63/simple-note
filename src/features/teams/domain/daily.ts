import { HEADING } from "../../decisions/domain/decisions";
import { readRecap, type Recap } from "./recap";

/**
 * Copilot に、出た会議の議事録をまとめて書いてもらい、1回の貼り付けで会議ごとに分ける。
 * 頼む文（DAILY_PROMPT）と答えの読み取り（splitMeetings）は対なので、片方だけ変えない。
 */

const MEETING = /^(?:会議|ミーティング|meeting)(?:名)?\s*\d*\s*[:：]\s*(\S.*?)\s*$/i;
const NOTHING = /^[\s#*-]*会議なし[\s*。]*$/;
const PRIVATE = /(?<!\d)[1１]\s*(?:on|対|[:：])\s*[1１](?!\d)|面談|面接|人事|査定|機密|\bprivate\b|\bconfidential\b/i;
const FENCE = /^\s*(`{3,}|~{3,})\s*(\S*)\s*$/;

export const DAILY_PROMPT = `私が参加した Teams の会議のうち、前の営業日の0時から今までに終わったものを、会議ごとの議事録にまとめてください。

守ること：
- 文字起こしか会議の要約が残っている会議だけを書く。残っていない会議は書かない。
- 参加者が2人だけの会議と、予定が「非公開」の会議は書かない。
- 会議の記録にあることだけを使い、推測で足さない。
- 会議名は予定表の件名のまま書く。日時は会議が始まった日と、24時間制の時刻で書く。
- 決まったことは「決定事項」、まだ決まっていないことは「未決事項」、だれかがすることは「宿題」に入れる。
- 宿題の行の終わりに、担当が分かれば「@名前」（敬称なし）、期限が分かれば「〆月/日」を付ける。分からなければ何も付けない。
- 中身の無い見出しは書かない。
- 会議が1つも無ければ「会議なし」とだけ答える。
- 会議の数だけ次の形をくり返し、全部を1つのコードブロックに入れて答える。出典の番号や、前後の説明は書かない。

\`\`\`markdown
# 会議：予定表の件名
日時：2026-12-25 10:00〜10:30
参加者：名前、名前

## 要約
- 内容

## 決定事項
- 内容

## 未決事項
- 内容

## 宿題
- 内容 @名前 〆12/25
\`\`\``;

export const isDailyPrompt = (text: string) => text.includes(DAILY_PROMPT.slice(0, DAILY_PROMPT.indexOf("\n")));
/** 「会議なし」とだけ書いた答え */
export const isNoMeeting = (text: string) => NOTHING.test(text.replace(/^\s*(?:`{3,}|~{3,}).*$/gm, "").trim());
/** 出た人だけの話になりやすい会議。このアプリは全員が読めるので、はじめは選ばない */
export const looksPrivate = (name: string) => PRIVATE.test(name);

/** 会議の区切り（「# 会議：開発定例」）なら、その名前。書式が崩れて太字の行になった物も読む */
function meetingHead(line: string): string {
  const text = HEADING.exec(line)?.[2] ?? /^\s*\*\*(.+?)\*\*\s*$/.exec(line)?.[1] ?? "";
  return MEETING.exec(text.replaceAll("**", "").trim())?.[1] ?? "";
}

export type Digest = {
  meetings: Recap[];
  /** どの会議にも入らなかった文（Copilot の前置きなど）。画面で知らせる */
  rest: string;
};

/** 貼った答えを会議ごとに分ける。会議の区切りが無ければ meetings は空 */
export function splitMeetings(text: string, people: string[]): Digest {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const found: { name: string; lines: string[] }[] = [];
  const rest: string[] = [];
  let now: { name: string; lines: string[] } | null = null;
  /** 答え全体（か会議1つ）を包むコードブロックの中か */
  let wrap = false;
  /** 会議の文に書かれたコードブロックの中か */
  let inner = false;

  for (const [i, line] of lines.entries()) {
    const [, mark = "", lang = ""] = FENCE.exec(line) ?? [];
    if (!wrap && !inner && mark && /^(?:markdown|md|text)?$/i.test(lang) && meetingHead(lines.slice(i + 1).find((l) => l.trim()) ?? "")) {
      wrap = true;
      now = null;
      continue;
    }
    if (wrap && mark && !inner && !lang) {
      wrap = false;
      now = null;
      continue;
    }
    if (mark) inner = !inner || !!lang;
    const name = inner ? "" : meetingHead(line);
    if (name) found.push((now = { name, lines: [] }));
    else (now?.lines ?? rest).push(line);
  }
  return { meetings: found.map((m) => readRecap([`件名：${m.name}`, ...m.lines].join("\n"), people)), rest: rest.join("\n").trim() };
}
