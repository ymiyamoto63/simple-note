import { ulid } from "../../shared/ulid.ts";
import type { Db } from "../db.ts";
import { GRAPH, type Graph } from "./graph.ts";

/**
 * Teams 会議 → 議事録ページの自動作成。
 * 社内サーバーには Microsoft からの通知（Webhook）が届かないので、サーバーから定期的に見に行く。
 * 1. 対象メンバーの予定表から、ここ数時間に終わった Teams 会議を探す
 * 2. Copilot の要約（AI Insights）ができていれば、要約・宿題・録画への振り返りリンクを1ページにする
 * 要約は会議後、最大4時間ほどで出来る。同じ要約は二度書かない。
 */
const LOOKBACK_H = 8;

export type MeetingConfig = { users: string[]; folder: string };

type Insight = {
  id: string;
  createdDateTime?: string;
  endDateTime?: string;
  recapUrl?: string;
  meetingNotes?: { title?: string; text?: string; subpoints?: { title?: string; text?: string }[] }[];
  actionItems?: { title?: string; text?: string; ownerDisplayName?: string }[];
};
type Meeting = {
  id?: string;
  subject?: string;
  startDateTime?: string;
  endDateTime?: string;
  joinWebUrl?: string;
  participants?: { organizer?: { upn?: string; identity?: { user?: { displayName?: string } } }; attendees?: { upn?: string; identity?: { user?: { displayName?: string } } }[] };
};
type Event = { subject?: string; isOnlineMeeting?: boolean; onlineMeeting?: { joinUrl?: string } | null; end?: { dateTime: string } };

const jstParts = (d: Date) => {
  const t = new Date(d.getTime() + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return { ymd: `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`, hm: `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}` };
};

export function renderMeeting(meeting: Meeting, insight: Insight): { title: string; body: string; date: Date } {
  const date = new Date(meeting.startDateTime ?? insight.createdDateTime ?? Date.now());
  const { ymd } = jstParts(date);
  const hm = (d?: string) => (d ? jstParts(new Date(d)).hm : "");
  const title = `${meeting.subject || "Teams 会議"} ${ymd}`;
  const names = [meeting.participants?.organizer, ...(meeting.participants?.attendees ?? [])]
    .map((p) => p?.identity?.user?.displayName || p?.upn)
    .filter(Boolean);
  const lines: string[] = [];
  lines.push(`日時：${ymd} ${hm(meeting.startDateTime)}〜${hm(meeting.endDateTime ?? insight.endDateTime)}`);
  if (names.length) lines.push(`参加：${names.join("、")}`);
  lines.push("", "## 要約", "");
  for (const n of insight.meetingNotes ?? []) {
    if (n.title) lines.push(`### ${n.title}`, "");
    if (n.text) lines.push(n.text, "");
    for (const s of n.subpoints ?? []) lines.push(`- ${s.title ? `**${s.title}**：` : ""}${s.text ?? ""}`);
    if (n.subpoints?.length) lines.push("");
  }
  if (!insight.meetingNotes?.length) lines.push("（要約はありません）", "");
  lines.push("## 宿題", "");
  for (const a of insight.actionItems ?? []) lines.push(`- [ ] ${a.text || a.title}${a.ownerDisplayName ? `（${a.ownerDisplayName}）` : ""}`);
  if (!insight.actionItems?.length) lines.push("（宿題はありません）");
  lines.push("", "## リンク", "");
  if (insight.recapUrl) lines.push(`- [録画と振り返りを Teams で開く](${insight.recapUrl})`);
  if (meeting.joinWebUrl) lines.push(`- [Teams の会議](${meeting.joinWebUrl})`);
  lines.push("", "<details>", "<summary>このページについて</summary>", "", "会議の後に Copilot の要約から自動で作られました。自由に書き足して構いません。", "", "</details>", "");
  return { title, body: lines.join("\n"), date };
}

export function meetingImporter(db: Db, graph: Graph, cfg: MeetingConfig, onWrite: (pageId: string) => void, log = console) {
  const ids = new Map<string, string>();
  let running = false;

  async function userId(u: string) {
    if (/^[0-9a-f-]{36}$/i.test(u)) return u;
    const hit = ids.get(u);
    if (hit) return hit;
    const id = (await graph.json<{ id: string }>(`/users/${encodeURIComponent(u)}?$select=id`)).id;
    ids.set(u, id);
    return id;
  }

  const seen = (insightId: string) => !!db.sql.prepare("SELECT 1 FROM meetings WHERE insight_id = ?").get(insightId);

  const mark = (key: string, pageId: string | null) => db.sql.prepare("INSERT OR IGNORE INTO meetings (insight_id, page_id, at) VALUES (?, ?, ?)").run(key, pageId, Date.now());

  async function importInsight(uid: string, meeting: Meeting, insightId: string, occurrence: string) {
    // 振り返りのリンク（recapUrl）は beta にしかないので beta で取る
    const path = `/copilot/users/${uid}/onlineMeetings/${meeting.id}/aiInsights/${insightId}`;
    const insight = await graph.json<Insight>(`${GRAPH}/beta${path}`).catch(() => graph.json<Insight>(path));
    const { title, body, date } = renderMeeting(meeting, insight);
    const id = ulid();
    const res = db.save({ id, title, body, folder: cfg.folder, pinned: false, createdAt: date.getTime() }, null, "Teams 会議");
    if (!res.ok) return;
    mark(insightId, id);
    mark(occurrence, id);
    onWrite(id);
    log.info(`[meetings] 議事録を作成: ${title}`);
  }

  /** 1回分の確認。戻り値は作ったページ数 */
  async function run(now = Date.now()) {
    if (running) return 0;
    running = true;
    let made = 0;
    try {
      const start = new Date(now - LOOKBACK_H * 3600_000).toISOString();
      const end = new Date(now).toISOString();
      for (const u of cfg.users) {
        try {
          const uid = await userId(u);
          const ev = await graph.json<{ value: Event[] }>(
            `/users/${uid}/calendarView?startDateTime=${start}&endDateTime=${end}&$select=subject,isOnlineMeeting,onlineMeeting,end&$top=100`,
          );
          for (const e of ev.value) {
            const join = e.isOnlineMeeting ? e.onlineMeeting?.joinUrl : undefined;
            if (!join || !e.end || new Date(e.end.dateTime + "Z").getTime() > now) continue; // 終わった会議だけ
            const found = await graph.json<{ value: Meeting[] }>(`/users/${uid}/onlineMeetings?$filter=JoinWebUrl eq '${join.replace(/'/g, "''")}'`).catch(() => ({ value: [] as Meeting[] }));
            const meeting = found.value[0];
            if (!meeting?.id) continue;
            const ins = await graph.json<{ value: { id: string }[] }>(`/copilot/users/${uid}/onlineMeetings/${meeting.id}/aiInsights?$select=id`).catch(() => ({ value: [] as { id: string }[] }));
            // 同じ会議に対象メンバーが何人いても1ページだけ（定例は回ごとに別ページ）
            const occurrence = `join:${join}@${e.end.dateTime.slice(0, 10)}`;
            for (const i of ins.value) {
              if (seen(i.id)) continue;
              if (seen(occurrence)) {
                mark(i.id, null);
                continue;
              }
              await importInsight(uid, meeting, i.id, occurrence);
              made++;
            }
          }
        } catch (e) {
          log.warn(`[meetings] ${u} の確認に失敗: ${String(e).slice(0, 300)}`);
        }
      }
      db.set("meetings:last", { at: Date.now(), made });
      return made;
    } finally {
      running = false;
    }
  }
  return { run };
}
