import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import type { Db } from "../db.ts";

/**
 * 自動バックアップ。毎晩1回と、変更があった時は1時間おき。
 *   <BACKUP_DIR>/notes-YYYY-MM-DD.db     … 毎晩の DB（SQLite の VACUUM INTO で、動かしたまま安全にコピー）
 *   <BACKUP_DIR>/notes-YYYY-MM-DD-HH.db  … その時刻台の DB
 *   <BACKUP_DIR>/files/                … 添付（中身の sha256 が名前で変わらないので、新しい物だけ足していく）
 *   <BACKUP_DIR>/settings/             … .env の控え（env.txt）と、証明書（tls/）
 * 指定した日数より古い DB は消す。添付は、アプリで完全に消したものだけを消す（それ以外は、どの日の DB からでも戻せるように残す）。
 * 戻すのは restore.ts。
 * BACKUP_DIR は ./data とは別のディスク（NAS など）にしておくのがおすすめ。
 */
export type BackupConfig = { dir: string; dataDir: string; keepDays: number; hour: number; /** 1時間おきの分を残す日数。0 なら取らない。無ければ keepDays と同じ */ hourlyDays?: number; settings?: string; certs?: string[] };

/** 最後に成功したバックアップ（kv の backup:last）と、その後の失敗（backup:error。成功すると消える） */
export type BackupResult = { at: number; name: string; size: number; pages: number; /** 取った時点の db.changeMark */ mark?: string };
export type BackupError = { at: number; message: string };

/** 戻す前の DB を取っておくフォルダの名前の頭 */
export const BEFORE_RESTORE = "before-restore-";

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

const NAME = /^notes-(\d{4})-(\d{2})-(\d{2})(?:-(\d{2}))?\.db$/;
/** バックアップの DB の名前から、いつの分かを読む。違う名前なら null */
export function backupTime(file: string): { at: number; hourly: boolean } | null {
  const m = NAME.exec(file);
  return m && { at: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0)).getTime(), hourly: m[4] !== undefined };
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function backupJob(db: Db, cfg: BackupConfig, log: Pick<Console, "info"> = console) {
  const hourlyDays = Math.min(cfg.hourlyDays ?? cfg.keepDays, cfg.keepDays);
  const taken = (name: string) => existsSync(join(cfg.dir, name));

  /** 今取る分の名前。無ければ null。10分おきに呼ぶ（再起動しても取りこぼさない） */
  function next(now: Date): string | null {
    const daily = `notes-${ymd(now)}.db`;
    if (now.getHours() >= cfg.hour && !taken(daily)) return daily;
    const hourly = `notes-${ymd(now)}-${String(now.getHours()).padStart(2, "0")}.db`;
    return hourlyDays > 0 && !taken(hourly) && db.get<BackupResult>("backup:last")?.mark !== db.changeMark() ? hourly : null;
  }
  const due = (now = new Date()) => next(now) !== null;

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
    const name = next(now) ?? `notes-${ymd(now)}.db`;
    const mark = db.changeMark();
    // 前の回が途中で止まって残した分も片付ける
    for (const f of readdirSync(cfg.dir)) if (/^notes-.*\.db\.tmp/.test(f)) rmSync(join(cfg.dir, f), { force: true });
    const tmp = join(cfg.dir, `${name}.tmp`);
    db.sql.prepare("VACUUM INTO ?").run(tmp);
    const pages = seal(tmp, now);

    // 添付。途中で止まっても壊れたファイルが「コピー済み」に見えないよう、書き終えてから名前を付ける
    let copied = 0;
    const src = join(cfg.dataDir, "files");
    if (existsSync(src)) {
      for (const f of readdirSync(src)) {
        const to = join(cfg.dir, "files", f);
        if (!existsSync(to)) {
          try {
            copyFileSync(join(src, f), `${to}.tmp`);
          } catch (e) {
            if (!existsSync(join(src, f))) continue; // コピーする直前に、完全に消された
            throw e;
          }
          renameSync(`${to}.tmp`, to);
          copied++;
        }
      }
    }
    for (const name of db.removedFiles("backup", now.getTime())) {
      rmSync(join(cfg.dir, "files", name), { force: true });
      db.fileRemovedFrom("backup", name);
    }
    copySettings();
    // DB は最後に名前を付ける。ここまで来ていなければ due() が次の回でやり直す
    renameSync(tmp, join(cfg.dir, name));

    // 古い DB を消す
    const cutoff = (days: number) => now.getTime() - days * 86400_000;
    let removed = 0;
    for (const f of readdirSync(cfg.dir)) {
      const t = backupTime(f);
      if (t && t.at < cutoff(t.hourly ? hourlyDays : cfg.keepDays)) {
        rmSync(join(cfg.dir, f), { force: true });
        removed++;
      }
    }
    // 戻した時に取っておいた、戻す前の DB（restore.ts）
    for (const f of readdirSync(cfg.dataDir)) {
      if (f.startsWith(BEFORE_RESTORE) && statSync(join(cfg.dataDir, f)).mtimeMs < cutoff(cfg.keepDays)) rmSync(join(cfg.dataDir, f), { recursive: true, force: true });
    }
    const size = statSync(join(cfg.dir, name)).size;
    log.info(`[backup] ${name}（${Math.round(size / 1024)} KB）、添付 ${copied} 件を追加、古い ${removed} 件を削除`);
    db.set("backup:last", { at: now.getTime(), name, size, pages, mark } satisfies BackupResult);
    return { name, copied, removed };
  }

  /** サーバーを作り直す時に要る物。証明書の鍵が入るので、持ち主だけが読めるようにする */
  function copySettings() {
    const dir = join(cfg.dir, "settings");
    const write = (to: string, body: Buffer | string) => {
      rmSync(`${to}.tmp`, { force: true });
      writeFileSync(`${to}.tmp`, body, { mode: 0o600 });
      renameSync(`${to}.tmp`, to);
    };
    const own = join(cfg.dataDir, "tls");
    const certs = new Set([...(existsSync(own) ? readdirSync(own).map((f) => join(own, f)) : []), ...(cfg.certs ?? [])].filter((f) => existsSync(f) && statSync(f).isFile()));
    if (certs.size) mkdirSync(join(dir, "tls"), { recursive: true, mode: 0o700 });
    for (const f of certs) write(join(dir, "tls", basename(f)), readFileSync(f));
    if (cfg.settings) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      write(join(dir, "env.txt"), cfg.settings);
    }
  }

  return { due, run };
}

const HANG_MS = 3 * 3600_000;

/**
 * 別のスレッドで取る（backup.worker.ts）。DB のコピーや、NAS の返事が遅い時に、ほかの人の保存を待たせないため。
 * 前の回が終わっていなければ重ねて始めない。長く終わらなければ、失敗として知らせる
 */
export function backupThread(db: Db, dbFile: string, cfg: BackupConfig, log: Pick<Console, "info"> = console) {
  let since = 0;
  return async function run(now = Date.now()) {
    if (since) {
      if (now - since > HANG_MS) db.set("backup:error", { at: now, message: "3時間たっても終わりません。バックアップ先につながるか確かめてください" } satisfies BackupError);
      return;
    }
    since = now;
    try {
      const worker = new Worker(new URL("./backup.worker.ts", import.meta.url), { workerData: { dbFile, cfg } satisfies BackupWork });
      worker.on("message", (line) => log.info(line));
      await new Promise<void>((resolve, reject) => {
        worker.on("error", reject);
        worker.on("exit", (code) => (code ? reject(new Error(`バックアップが途中で止まりました（${code}）`)) : resolve()));
      });
    } finally {
      since = 0;
    }
  };
}
export type BackupWork = { dbFile: string; cfg: BackupConfig };
