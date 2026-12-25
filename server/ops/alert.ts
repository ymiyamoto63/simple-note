import type { Db } from "../db.ts";
import { esc, type Mail, type SendMail } from "../due/mail.ts";
import type { ErrorKind } from "./screenErrors.ts";
import { ALERT_STATE, type AlertState, type Problem } from "./status.ts";

/**
 * サーバーの困り事を、管理者（ADMIN_MAIL）へメールで知らせる。10分おきに呼ぶ。
 *   - 続いている事（バックアップの失敗・容量・証明書の期限など）: 起きた時と、続く間は1日1回。直ったらもう1通
 *   - 起きた事（サーバーや画面のエラー・前回の異常な止まり方）: ためておき、多くても6時間に1通
 * サーバーごと止まっている間は送れない（次に動いた時に、異常な止まり方だったことを知らせる）
 */
const DAY = 86400_000;
const HOUR = 3600_000;
const EVENT_GAP = 6 * HOUR;
/** 直ってすぐにまた起きる物で、何通も送らないため */
const FLAP = HOUR;
const EVENTS = "events";
const TITLES: Record<ErrorKind, string> = { server: "サーバーの処理でエラーが起きました", screen: "利用者の画面でエラーが起きました", stopped: "前回、サーバーが正しい手順で止まりませんでした（停電・強制終了・エラーなど）" };

export type AlertConfig = { to: string; origin: string | null; logDir: string };

export function adminAlert(db: Db, cfg: AlertConfig, inspect: () => Promise<Problem[]>, send: SendMail, log: Pick<Console, "info"> = console) {
  let events = new Map<ErrorKind, { count: number; samples: Set<string> }>();
  let running = false;

  /** エラーが起きたことをためる。メールは次の run で送る */
  function report(kind: ErrorKind, message = "") {
    const e = events.get(kind) ?? { count: 0, samples: new Set() };
    e.count++;
    if (message && e.samples.size < 5) e.samples.add(message.replace(/\s+/g, " ").slice(0, 200));
    events.set(kind, e);
  }

  async function run(now = Date.now()): Promise<void> {
    if (running) return;
    running = true;
    const saved = db.get<AlertState>(ALERT_STATE);
    const known = saved?.to === cfg.to;
    const sent = { ...saved?.sent };
    try {
      // メールが送れないことは、メールでは知らせられない（ホームと設定に出る）
      const problems = (await inspect()).filter((p) => p.key !== "admin-mail");
      const fresh = problems.filter((p) => now - (sent[p.key]?.at ?? 0) >= DAY);
      const fixed = Object.entries(sent).filter(([key, s]) => key !== EVENTS && now - s.at >= FLAP && !problems.some((p) => p.key === key));
      const taken = events.size && now - (sent[EVENTS]?.at ?? 0) >= EVENT_GAP ? events : null;
      if (fresh.length || fixed.length || taken || !known) {
        if (taken) events = new Map();
        const sections = [
          // 1つでも知らせる時は、続いている物も全部載せる
          { title: "対応が必要です", items: fresh.length || !known ? problems.map((p) => p.text) : [] },
          { title: "エラーの記録", items: [...(taken ?? [])].flatMap(([kind, e]) => [`${TITLES[kind]}${kind === "stopped" ? "" : `（${e.count}件）`}`, ...[...e.samples].map((s) => `　${s}`)]) },
          { title: "直りました", items: fixed.map(([, s]) => s.text) },
        ];
        try {
          await send(alertMail(sections, cfg));
        } catch (e) {
          // 送れなかったエラーは、次の回にもう一度送る
          for (const [kind, old] of taken ?? []) {
            const cur = events.get(kind);
            events.set(kind, { count: old.count + (cur?.count ?? 0), samples: new Set([...old.samples, ...(cur?.samples ?? [])].slice(0, 5)) });
          }
          throw e;
        }
        log.info("[admin-mail] 管理者へ送信");
        if (fresh.length || !known) for (const p of problems) sent[p.key] = { at: now, text: p.text };
        for (const [key] of fixed) delete sent[key];
        if (taken) sent[EVENTS] = { at: now, text: "" };
      }
      const next: AlertState = { to: cfg.to, sent, error: null };
      if (JSON.stringify(next) !== JSON.stringify(saved)) db.set(ALERT_STATE, next);
    } catch (e) {
      db.set(ALERT_STATE, { to: known ? cfg.to : "", sent, error: e instanceof Error ? e.message : String(e) } satisfies AlertState);
      throw e;
    } finally {
      running = false;
    }
  }

  return { report, run };
}

function alertMail(all: { title: string; items: string[] }[], cfg: AlertConfig): Mail {
  const sections = all.filter((s) => s.items.length);
  if (!sections.length) sections.push({ title: "つながりました", items: ["サーバーの異常を、これからこのアドレスへ知らせます。今は困り事はありません"] });
  const link = cfg.origin && `${cfg.origin}/settings`;
  const foot = [`詳しい記録は、サーバーの ${cfg.logDir} にあります。`, ...(link ? [`今の状態: ${link}`] : [])];
  const first = sections[0]?.items[0] ?? "";
  return {
    subject: `[サクノ] ${sections[0]?.title}: ${[...first].slice(0, 50).join("")}`,
    text: [...sections.flatMap((s) => [`■ ${s.title}`, ...s.items.map((i) => `・${i}`), ""]), ...foot].join("\n"),
    html: [...sections.map((s) => `<p><b>${esc(s.title)}</b></p><ul>${s.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`), ...foot.map((f) => `<p>${esc(f)}</p>`)].join("\n"),
  };
}
