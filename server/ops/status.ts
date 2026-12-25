import { statfsSync, statSync } from "node:fs";
import type { ServerStatus } from "../../shared/types.ts";
import type { BackupError, BackupResult } from "./backup.ts";
import { DUE_STATE, type DueState } from "../due/notify.ts";
import type { CopyFailure } from "../m365/sharepoint.ts";
import type { Db } from "../db.ts";

/** 毎晩1回なので、2日あいたら止まっているとみなす */
const STALE_MS = 48 * 3600_000;
const LOW_BYTES = 1024 ** 3;

/** backupDir が null ならバックアップは止めてある（BACKUP_KEEP_DAYS=0） */
export type StatusConfig = { dataDir: string; backupDir: string | null; keepDays: number; startedAt: number; sharepoint?: boolean; teamsDue?: boolean };

function disk(dir: string) {
  try {
    const s = statfsSync(dir);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

function onSameDisk(a: string, b: string) {
  try {
    return statSync(a).dev === statSync(b).dev;
  } catch {
    return false;
  }
}

/** サーバーの調子。設定の画面と、困った時だけホームに出す知らせに使う */
export function serverStatus(db: Db, cfg: StatusConfig, now = Date.now()): ServerStatus {
  const last = db.get<BackupResult>("backup:last");
  const error = db.get<BackupError>("backup:error");
  const dataDisk = disk(cfg.dataDir);
  const backupDisk = cfg.backupDir ? disk(cfg.backupDir) : null;
  const warnings: string[] = [];
  if (cfg.backupDir) {
    if (error) warnings.push("バックアップに失敗しています");
    // 起動してすぐは、止まっていた間の分をまだ取れていないだけかもしれない
    else if (now - Math.max(last?.at ?? 0, cfg.startedAt) > STALE_MS) warnings.push("バックアップが2日以上取れていません");
  }
  if (dataDisk && dataDisk.free < LOW_BYTES) warnings.push("サーバーのディスクの空きが 1GB を切りました");
  if (backupDisk && backupDisk.free < LOW_BYTES) warnings.push("バックアップ先のディスクの空きが 1GB を切りました");
  const skipped = cfg.sharepoint ? (db.get<CopyFailure[]>("sp:failed") ?? []).map(({ title, error }) => ({ title, error })) : [];
  if (skipped.length) warnings.push(`SharePoint にコピーできていないページや添付が${skipped.length}件あります`);
  const dueError = cfg.teamsDue ? db.get<DueState>(DUE_STATE)?.error : null;
  if (dueError) warnings.push(`Teams へ期限を知らせられませんでした（${dueError}）`);
  return { skipped, backup: cfg.backupDir ? { last, error, keepDays: cfg.keepDays } : null, dataDisk, backupDisk, sameDisk: !!cfg.backupDir && onSameDisk(cfg.dataDir, cfg.backupDir), warnings };
}
