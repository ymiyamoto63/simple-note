import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Db } from "./db.ts";

/**
 * 毎晩の自動バックアップ。
 *   <BACKUP_DIR>/notes-YYYY-MM-DD.db   … その日の DB（SQLite の VACUUM INTO で、動かしたまま安全にコピー）
 *   <BACKUP_DIR>/files/                … 添付（中身の sha256 が名前で変わらないので、新しい物だけ足していく）
 * 指定した日数より古い DB は消す。添付は消さない（どの日の DB からでも戻せるように）。
 * BACKUP_DIR は ./data とは別のディスク（NAS など）にしておくのがおすすめ。
 */
export type BackupConfig = { dir: string; dataDir: string; keepDays: number; hour: number };

/** 最後に成功したバックアップ（kv の backup:last）と、その後の失敗（backup:error。成功すると消える） */
export type BackupResult = { at: number; name: string; size: number; pages: number };
export type BackupError = { at: number; message: string };

/** コピーを実際に開いて壊れていないことを確かめ、戻した時に見分けられる印（epoch）を付ける */
function seal(file: string, now: Date): number {
  const copy = new DatabaseSync(file);
  try {
    const check = Object.values(copy.prepare("PRAGMA quick_check").get() ?? {})[0];
    if (check !== "ok") throw new Error(`コピーが壊れています: ${check}`);
    copy.prepare("INSERT INTO kv (k, v) VALUES ('epoch', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(JSON.stringify({ id: randomUUID(), at: now.getTime() }));
    return (copy.prepare("SELECT count(*) AS n FROM pages WHERE deleted_at IS NULL").get() as { n: number }).n;
  } finally {
    copy.close();
  }
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function backupJob(db: Db, cfg: BackupConfig, log = console) {
  /** 今日の分がまだ無く、決めた時刻を過ぎていれば取る。10分おきに呼ぶ（再起動しても取りこぼさない） */
  function due(now = new Date()) {
    return now.getHours() >= cfg.hour && !existsSync(join(cfg.dir, `notes-${ymd(now)}.db`));
  }

  function run(now = new Date()) {
    try {
      const res = copy(now);
      db.set("backup:error", null);
      return res;
    } catch (e) {
      db.set("backup:error", { at: now.getTime(), message: String((e as Error)?.message ?? e).slice(0, 300) });
      throw e;
    }
  }

  function copy(now: Date) {
    mkdirSync(join(cfg.dir, "files"), { recursive: true });
    const name = `notes-${ymd(now)}.db`;
    const tmp = join(cfg.dir, `${name}.tmp`);
    rmSync(tmp, { force: true });
    db.sql.prepare("VACUUM INTO ?").run(tmp);
    const pages = seal(tmp, now);

    // 添付。途中で止まっても壊れたファイルが「コピー済み」に見えないよう、書き終えてから名前を付ける
    let copied = 0;
    const src = join(cfg.dataDir, "files");
    if (existsSync(src)) {
      for (const f of readdirSync(src)) {
        const to = join(cfg.dir, "files", f);
        if (!existsSync(to)) {
          copyFileSync(join(src, f), `${to}.tmp`);
          renameSync(`${to}.tmp`, to);
          copied++;
        }
      }
    }
    // DB は最後に名前を付ける。ここまで来ていなければ due() が次の回でやり直す
    renameSync(tmp, join(cfg.dir, name));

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
    db.set("backup:last", { at: now.getTime(), name, size, pages } satisfies BackupResult);
    return { name, copied, removed };
  }

  return { due, run };
}
