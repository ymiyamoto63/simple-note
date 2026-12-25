import type { Server } from "node:http";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { sessionOf } from "./accounts/session.ts";
import { createApp } from "./app.ts";
import { httpsRedirect } from "./http/redirect.ts";
import { liveHub } from "./live.ts";
import { adminAlert } from "./ops/alert.ts";
import { backupThread } from "./ops/backup.ts";
import { keepConsole, logConfig, logFile } from "./ops/log.ts";
import { ALERT_STATE, inspect, type StatusConfig } from "./ops/status.ts";
import { Db } from "./db.ts";
import { mailConfig, mailSender } from "./due/mail.ts";
import { dueNotifier, publicOrigin } from "./due/notify.ts";
import { folderCopy } from "./export/folder-copy.ts";
import { graphClient } from "./m365/graph.ts";
import { meetingImporter } from "./m365/meetings.ts";
import { removeFile } from "./files/remove.ts";
import { settingsText } from "./ops/settings.ts";
import { sharepointCopy } from "./m365/sharepoint.ts";
import { defaultHosts, ensureLocalCerts, loadCerts, type TlsFiles } from "./http/tls.ts";

/**
 * 社内サーバー1台で動く本体。docker compose up で起動する。
 *   - 画面（dist/）と API と WebSocket を https（HTTPS_PORT、既定 8443）で配る。
 *     http（PORT、既定 8080）は画面の表示を https へ転送し、API などは移行中の古い画面のために答え続ける。HTTPS=0 で http だけ
 *   - データは DATA_DIR（既定 /data）の notes.db と files/ だけ。バックアップはこのフォルダを丸ごと
 *   - Microsoft 365 の設定があれば、SharePoint へのコピーと Teams 議事録の取り込みを定期実行
 *   - 操作とエラーの記録を DATA_DIR/logs に残し、管理者のアドレスの設定があれば、困り事をメールで知らせる
 *   - チャネルのメールアドレスの設定があれば、やることの期限を営業日の朝にメールで知らせる
 */
const env = process.env; // .env の「名前=」だけの行は空文字で届くので、既定の値は || で補う
const PORT = Number(env.PORT || 8080);
const DATA_DIR = env.DATA_DIR ?? "/data";
const STATIC_DIR = env.STATIC_DIR ?? join(import.meta.dirname, "..", "dist");
const HTTPS_ON = env.HTTPS !== "0";
const HTTPS_PORT = Number(env.HTTPS_PORT || 8443);
// 利用者がつなぐ番号（docker のポート割り当てで中と外が違う時に使う）
const PUBLIC_HTTPS_PORT = Number(env.PUBLIC_HTTPS_PORT || HTTPS_PORT);

mkdirSync(DATA_DIR, { recursive: true });
keepConsole(logFile(logConfig(env, DATA_DIR)));
// 思わぬ例外では、理由を記録に残して止まる（docker が起動し直す）
process.on("uncaughtException", (e) => {
  console.error("[stop] 思わぬエラーで止まります", e);
  process.exit(1);
});
const db = new Db(join(DATA_DIR, "notes.db"));

// ---------- 証明書: TLS_CERT/TLS_KEY があればそれ、無ければローカル CA で自動発行 ----------
const ownCert = env.TLS_CERT && env.TLS_KEY ? { cert: env.TLS_CERT, key: env.TLS_KEY } : null;
const loadTls = (): TlsFiles => (ownCert ? loadCerts(ownCert.cert, ownCert.key) : ensureLocalCerts(join(DATA_DIR, "tls"), defaultHosts(env.TLS_HOSTS)));
let tls = HTTPS_ON ? loadTls() : null;
if (tls) {
  console.info(`証明書: ${ownCert ? ownCert.cert : "ローカル CA（/ca.crt で配布）"}、${tls.notAfter.toISOString().slice(0, 10)} まで、名前 ${tls.hosts.join(" ")}`);
  if (!ownCert && !env.TLS_HOSTS) console.warn("TLS_HOSTS が空です。利用者がつなぐサーバー名・IP を .env の TLS_HOSTS に書いてください（証明書に入れる名前）");
}

const keepDays = Number(env.BACKUP_KEEP_DAYS || 14);
const BACKUP_DIR = env.BACKUP_DIR ?? "/backups";
/** 利用者がこのサーバーを開く名前（TLS_HOSTS・この機械の名前・証明書にある名前） */
const hostNames = () => [...defaultHosts(env.TLS_HOSTS), ...(tls?.hosts ?? [])];
const { hub, onUpgrade } = liveHub(hostNames, (cookie) => sessionOf(db, cookie)?.user.name ?? null);
const statusConfig: StatusConfig = {
  dataDir: DATA_DIR,
  backupDir: keepDays > 0 ? BACKUP_DIR : null,
  keepDays,
  startedAt: Date.now(),
  teamsDue: !!env.TEAMS_CHANNEL_MAIL,
  sharepoint: !!(env.M365_TENANT_ID && env.M365_CLIENT_ID && env.M365_CLIENT_SECRET && env.SP_SITE),
  cert: () => tls && { until: +tls.notAfter, own: !!ownCert },
};

// 管理者のアドレスがあれば、困り事をメールで知らせる
const adminMail = mailConfig(env, "ADMIN_MAIL");
if (adminMail && "missing" in adminMail) console.warn(`管理者へのメールは送りません。.env の ${adminMail.missing} を書いてください`);
const alert =
  adminMail && !("missing" in adminMail)
    ? adminAlert(db, { to: adminMail.to, origin: publicOrigin(env), logDir: "data/logs" }, async () => (await inspect(db, statusConfig)).problems, mailSender(adminMail))
    : null;
// 使わなくなった時に、前の送信の失敗を出し続けない
if (!alert) db.set(ALERT_STATE, null);
if (db.get<boolean>("running")) {
  console.warn("[start] 前回は、正しい手順で止まりませんでした（停電・強制終了・エラーなど）");
  alert?.report("stopped");
}
db.set("running", true);

const app = createApp(db, hub, DATA_DIR, STATIC_DIR, tls ? { httpsPort: PUBLIC_HTTPS_PORT, caCert: tls.ca } : null, statusConfig, hostNames, (kind, message) => alert?.report(kind, message));
const httpServer = serve(
  { fetch: (req, e) => (tls && httpsRedirect(req, PUBLIC_HTTPS_PORT)) || app.fetch(req, e), port: PORT, hostname: "0.0.0.0" },
  (i) => console.info(`サクノ: http://0.0.0.0:${i.port}${tls ? "（画面は https へ転送）" : ""}`),
) as Server;
const httpsServer = tls
  ? (serve(
      { fetch: app.fetch, port: HTTPS_PORT, hostname: "0.0.0.0", createServer: createHttpsServer, serverOptions: { key: tls.key, cert: tls.cert } },
      (i) => console.info(`サクノ: https://0.0.0.0:${i.port}`),
    ) as HttpsServer)
  : null;

httpServer.on("upgrade", onUpgrade);
httpsServer?.on("upgrade", onUpgrade);

// 期限の 30 日前に自動で作り直す（ローカル CA の時）。会社の証明書はファイルを差し替えれば翌日読み直す
if (httpsServer) {
  setInterval(() => {
    try {
      const next = loadTls();
      if (next.cert !== tls?.cert) {
        httpsServer.setSecureContext({ key: next.key, cert: next.cert });
        tls = next;
        console.info(`証明書を更新: ${next.notAfter.toISOString().slice(0, 10)} まで`);
      }
    } catch (e) {
      console.warn(`[tls] ${String(e).slice(0, 300)}`);
    }
  }, 24 * 3600_000).unref();
}

// ---------- 定期処理 ----------
const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
  const tick = () => fn().catch((e) => console.warn(`[${name}] ${String(e).slice(0, 500)}`));
  setTimeout(tick, 10_000).unref();
  setInterval(tick, ms).unref();
};

every(6 * 3600_000, "purge", async () => {
  const { pages, files } = db.purge();
  for (const name of files) removeFile(db, DATA_DIR, name, keepDays * 86400_000);
  if (pages) console.info(`[purge] ゴミ箱から ${pages} ページと添付 ${files.length} 件を完全に削除`);
});

if (alert) every(10 * 60_000, "admin-mail", () => alert.run());

// 自動バックアップ（BACKUP_DIR、既定 /backups。compose では ./backups）。BACKUP_KEEP_DAYS=0 で止める
if (keepDays > 0) {
  const hourlyDays = env.BACKUP_HOURLY_DAYS ? Number(env.BACKUP_HOURLY_DAYS) : keepDays;
  const backup = backupThread(db, join(DATA_DIR, "notes.db"), { dir: BACKUP_DIR, dataDir: DATA_DIR, keepDays, hourlyDays, hour: Number(env.BACKUP_HOUR || 3), settings: settingsText(env), certs: ownCert ? [ownCert.cert, ownCert.key] : [] });
  every(10 * 60_000, "backup", () => backup());
  console.info(`バックアップ: 毎日 ${env.BACKUP_HOUR || 3} 時以降${hourlyDays > 0 ? "と、変更があれば1時間おき" : ""}に ${BACKUP_DIR} へ（${keepDays}日分）`);
}

if (env.NOTE_EXPORT_DIR) {
  const copy = folderCopy(db, env.NOTE_EXPORT_DIR, DATA_DIR);
  every(5 * 60_000, "folder-copy", copy.run);
  console.info(`ノートと添付の書き出し: ${env.NOTE_EXPORT_DIR}（5分おき）`);
}

const m365 = env.M365_TENANT_ID && env.M365_CLIENT_ID && env.M365_CLIENT_SECRET
  ? graphClient({ tenantId: env.M365_TENANT_ID, clientId: env.M365_CLIENT_ID, clientSecret: env.M365_CLIENT_SECRET })
  : null;

if (m365 && env.SP_SITE) {
  // 既定のライブラリ名は、今のコピー先が変わらないよう、アプリの以前の名前のままにする
  const copy = sharepointCopy(db, m365, { site: env.SP_SITE, library: env.SP_LIBRARY || "軽量ノート" }, DATA_DIR);
  every(Number(env.SP_COPY_MINUTES || 5) * 60_000, "sharepoint", copy.run);
  console.info(`SharePoint へのコピー: ${env.SP_SITE} / ${env.SP_LIBRARY || "軽量ノート"}（${env.SP_COPY_MINUTES || 5}分おき）`);
}

if (m365 && env.MEETING_USERS) {
  const users = env.MEETING_USERS.split(",").map((s) => s.trim()).filter(Boolean);
  const imp = meetingImporter(db, m365, { users, folder: env.MEETING_FOLDER || "議事録" }, (pageId) => hub.broadcast({ type: "changed", pageId }));
  every(Number(env.MEETING_POLL_MINUTES || 15) * 60_000, "meetings", imp.run);
  console.info(`Teams 議事録の取り込み: ${users.length} 人（${env.MEETING_POLL_MINUTES || 15}分おき）`);
}

// Teams のチャネルのメールアドレスがあれば、営業日の朝にやることの期限を1通送る
const mail = mailConfig(env);
if (mail && "missing" in mail) console.warn(`期限の知らせは送りません。.env の ${mail.missing} を書いてください`);
else if (mail) {
  const hour = Number(env.TEAMS_DUE_HOUR || 9);
  const origin = publicOrigin(env);
  const notifier = dueNotifier(db, { hour, origin }, mailSender(mail));
  every(10 * 60_000, "teams-due", async () => {
    if (notifier.due()) await notifier.run();
  });
  console.info(`Teams への期限の知らせ: 営業日の ${hour} 時以降に1回、${mail.host}:${mail.port} から（リンク先 ${origin ?? "なし。TLS_HOSTS か PUBLIC_URL を設定してください"}）`);
}

const stop = () => {
  db.set("running", false);
  console.info("[stop] サーバーを止めます");
  httpServer.close();
  httpsServer?.close();
  db.sql.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
