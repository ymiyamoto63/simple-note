import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./db.ts";

/**
 * 毎晩の自動バックアップ。
 *   <BACKUP_DIR>/notes-YYYY-MM-DD.db   … その日の DB（SQLite の VACUUM INTO で、動かしたまま安全にコピー）
 *   <BACKUP_DIR>/files/                … 添付（中身の sha256 が名前で変わらないので、新しい物だけ足していく）
 * 指定した日数より古い DB は消す。添付は消さない（どの日の DB からでも戻せるように）。
 * BACKUP_DIR は ./data とは別のディスク（NAS など）にしておくのがおすすめ。
 */
export type BackupConfig = { dir: string; dataDir: string; keepDays: number; hour: number };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function backupJob(db: Db, cfg: BackupConfig, log = console) {
  /** 今日の分がまだ無く、決めた時刻を過ぎていれば取る。10分おきに呼ぶ（再起動しても取りこぼさない） */
  function due(now = new Date()) {
    return now.getHours() >= cfg.hour && !existsSync(join(cfg.dir, `notes-${ymd(now)}.db`));
  }

  function run(now = new Date()) {
    mkdirSync(join(cfg.dir, "files"), { recursive: true });
    const name = `notes-${ymd(now)}.db`;
    const tmp = join(cfg.dir, `${name}.tmp`);
    rmSync(tmp, { force: true });
    db.sql.prepare("VACUUM INTO ?").run(tmp);
    copyFileSync(tmp, join(cfg.dir, name));
    rmSync(tmp, { force: true });

    let copied = 0;
    const src = join(cfg.dataDir, "files");
    if (existsSync(src)) {
      for (const f of readdirSync(src)) {
        const to = join(cfg.dir, "files", f);
        if (!existsSync(to)) {
          copyFileSync(join(src, f), to);
          copied++;
        }
      }
    }

    // 古い DB を消す
    const cutoff = now.getTime() - cfg.keepDays * 86400_000;
    let removed = 0;
    for (const f of readdirSync(cfg.dir)) {
      const m = /^notes-(\d{4})-(\d{2})-(\d{2})\.db$/.exec(f);
      if (m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() < cutoff) {
        rmSync(join(cfg.dir, f), { force: true });
        removed++;
      }
    }
    const size = statSync(join(cfg.dir, name)).size;
    log.info(`[backup] ${name}（${Math.round(size / 1024)} KB）、添付 ${copied} 件を追加、古い ${removed} 件を削除`);
    db.set("backup:last", { at: now.getTime(), name });
    return { name, copied, removed };
  }

  return { due, run };
}
