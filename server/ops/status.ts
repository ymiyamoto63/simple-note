import { stat, statfs } from "node:fs/promises";
import type { ServerStatus } from "../../shared/types.ts";
import type { BackupError, BackupResult } from "./backup.ts";
import { DUE_STATE, type DueState } from "../due/notify.ts";
import type { CopyFailure } from "../m365/sharepoint.ts";
import type { Db } from "../db.ts";

/** 毎晩1回なので、2日あいたら止まっているとみなす */
const STALE_MS = 48 * 3600_000;
const LOW_BYTES = 1024 ** 3;

/** backupDir が null ならバックアップは止めてある（BACKUP_KEEP_DAYS=0） */
export type StatusConfig = { dataDir: string; backupDir: string | null; keepDays: number; startedAt: number; sharepoint?: boolean; teamsDue?: boolean; /** 使っている証明書の期限。own は会社の証明書（自動では作り直さない） */ cert?: () => { until: number; own: boolean } | null };

type Disk = { free: number; total: number; dev: number };
const asking = new Map<string, Promise<Disk | null>>();
const WAIT_MS = 3000;

/** ディスクの空き。NAS が返事をしない時は待たずに null。返事を待っている間は、重ねて聞かない */
function disk(dir: string): Promise<Disk | null> {
  let p = asking.get(dir);
  if (!p) {
    p = Promise.all([statfs(dir), stat(dir)])
      .then(([s, { dev }]) => ({ free: s.bavail * s.bsize, total: s.blocks * s.bsize, dev }), () => null)
      .finally(() => asking.delete(dir));
    asking.set(dir, p);
  }
  return Promise.race([p, new Promise<null>((ok) => setTimeout(ok, WAIT_MS, null).unref())]);
}
const space = (d: Disk | null) => d && { free: d.free, total: d.total };

/** 管理者へのメール（alert.ts）の記録。sent は知らせた困り事と日時、to はつながったことを確かめた宛先 */
export type AlertState = { to: string; sent: Record<string, { at: number; text: string }>; error: string | null };
export const ALERT_STATE = "admin-mail";

/** 管理者に知らせること。key は、数や日時が変わっても同じ困り事だと分かるための名前 */
export type Problem = { key: string; text: string };
const DAY = 86400_000;

/** サーバーの調子。設定の画面と、困った時だけホームに出す知らせに使う */
export async function serverStatus(db: Db, cfg: StatusConfig, now = Date.now()): Promise<ServerStatus> {
  const { problems, ...status } = await inspect(db, cfg, now);
  return { ...status, warnings: problems.map((p) => p.text) };
}

/** 調子を調べる。problems は管理者へのメール（alert.ts）にも使う */
export async function inspect(db: Db, cfg: StatusConfig, now = Date.now()): Promise<Omit<ServerStatus, "warnings"> & { problems: Problem[] }> {
  const last = db.get<BackupResult>("backup:last");
  const error = db.get<BackupError>("backup:error");
  const [dataDisk, backupDisk] = await Promise.all([disk(cfg.dataDir), cfg.backupDir ? disk(cfg.backupDir) : null]);
  const problems: Problem[] = [];
  const add = (key: string, text: string) => problems.push({ key, text });
  if (cfg.backupDir) {
    if (error) add("backup", "バックアップに失敗しています");
    // 起動してすぐは、止まっていた間の分をまだ取れていないだけかもしれない
    else if (now - Math.max(last?.at ?? 0, cfg.startedAt) > STALE_MS) add("backup", "バックアップが2日以上取れていません");
  }
  if (dataDisk && dataDisk.free < LOW_BYTES) add("disk", "サーバーのディスクの空きが 1GB を切りました");
  if (backupDisk && backupDisk.free < LOW_BYTES) add("backup-disk", "バックアップ先のディスクの空きが 1GB を切りました");
  const skipped = cfg.sharepoint ? (db.get<CopyFailure[]>("sp:failed") ?? []).map(({ title, error }) => ({ title, error })) : [];
  if (skipped.length) add("sharepoint", `SharePoint にコピーできていないページや添付が${skipped.length}件あります`);
  const dueError = cfg.teamsDue ? db.get<DueState>(DUE_STATE)?.error : null;
  if (dueError) add("teams-due", `Teams へ期限を知らせられませんでした（${dueError}）`);
  const mailError = db.get<AlertState>(ALERT_STATE)?.error;
  if (mailError) add("admin-mail", `管理者へのメールを送れませんでした（${mailError}）`);
  const cert = cfg.cert?.();
  // ローカル CA の証明書は30日前に自動で作り直すので、それが動いていない時だけ
  if (cert && cert.until - now < (cert.own ? 30 : 14) * DAY) {
    const day = new Date(cert.until).toLocaleDateString("ja-JP", { year: "numeric", month: "numeric", day: "numeric" });
    add("cert", cert.until < now ? `証明書の期限が ${day} に切れました` : `証明書の期限が ${day} に切れます`);
  }
  const sameDisk = !!dataDisk && dataDisk.dev === backupDisk?.dev;
  return { skipped, backup: cfg.backupDir ? { last, error, keepDays: cfg.keepDays } : null, dataDisk: space(dataDisk), backupDisk: space(backupDisk), sameDisk, problems };
}
