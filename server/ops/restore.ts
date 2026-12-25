import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { BEFORE_RESTORE, backupTime } from "./backup.ts";
import { logConfig, logFile } from "./log.ts";

/**
 * バックアップから戻す。サーバーを止めてから使う（./restore.sh が、止める・戻す・動かすをまとめて行う）。
 * 今の DB は消さずに DATA_DIR/before-restore-… へ移すので、戻しすぎてもやり直せる
 */
export type RestoreDirs = { dataDir: string; backupDir: string };

const two = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;

/** 取った時刻。ファイルの日時は、別の場所へ移すと変わることがあるので、中の記録を読む。壊れていれば null */
function takenAt(file: string): number | null {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const at = db.prepare("SELECT json_extract(v, '$.at') AS at FROM kv WHERE k = 'epoch'").get()?.at;
    return typeof at === "number" ? at : null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

/** 戻せる分を、新しい順に */
export function backups(dir: string): { name: string; at: number; size: number }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => backupTime(f))
    .map((f) => {
      const { size, mtimeMs } = statSync(join(dir, f));
      return { name: f.slice("notes-".length, -".db".length), at: takenAt(join(dir, f)) ?? mtimeMs, size };
    })
    .sort((a, b) => b.at - a.at);
}

/** 今の DB を、書きかけの分（-wal）も含めて1つのファイルにする。ほかで開いていたら断る。壊れていて開けない時は、そのまま退避する */
function settle(file: string) {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = DELETE");
  } catch (e) {
    if (/locked|busy/i.test(String(e))) throw new Error("サーバーが動いています。止めてからもう一度実行してください", { cause: e });
  } finally {
    db?.close();
  }
}

/** コピーを確かめて、戻したことにブラウザが気付く印（epoch）を付ける。同じバックアップを2度戻しても、毎回違う印にする */
function prepare(file: string): number {
  const db = new DatabaseSync(file);
  try {
    const check = Object.values(db.prepare("PRAGMA quick_check").get() ?? {})[0];
    if (check !== "ok") throw new Error(`このバックアップは壊れています: ${check}`);
    db.prepare("UPDATE kv SET v = json_set(v, '$.id', ?) WHERE k = 'epoch'").run(randomUUID());
    db.prepare("DELETE FROM kv WHERE k = 'running'").run(); // 取った時に動いていた印（main.ts）
    return Number(db.prepare("SELECT count(*) AS n FROM pages WHERE deleted_at IS NULL").get()?.n);
  } finally {
    db.close();
  }
}

export function restore({ dataDir, backupDir }: RestoreDirs, name: string, now = new Date()) {
  const from = join(backupDir, `notes-${name}.db`);
  if (!backupTime(`notes-${name}.db`) || !existsSync(from)) throw new Error(`${name} のバックアップはありません`);
  mkdirSync(join(dataDir, "files"), { recursive: true });
  const file = join(dataDir, "notes.db");
  if (existsSync(file)) settle(file);

  // 今の DB に触る前に、戻す物をそろえて確かめる
  const tmp = join(dataDir, "restore.tmp.db");
  rmSync(tmp, { force: true });
  copyFileSync(from, tmp);
  let pages: number;
  try {
    pages = prepare(tmp);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  const missing = (dir: string, to: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => !f.endsWith(".tmp") && !existsSync(join(to, f))) : []);
  const copy = (dir: string, to: string) => {
    const list = missing(dir, to);
    for (const f of list) {
      copyFileSync(join(dir, f), join(dataDir, "restore.tmp"));
      renameSync(join(dataDir, "restore.tmp"), join(to, f));
    }
    return list.length;
  };
  const files = copy(join(backupDir, "files"), join(dataDir, "files"));
  // サーバーを作り直した時は、証明書も戻す（各端末に入れた CA をそのまま使える）
  const tls = join(dataDir, "tls");
  let certs = 0;
  if (!existsSync(join(tls, "ca.key")) && existsSync(join(backupDir, "settings", "tls"))) {
    mkdirSync(tls, { recursive: true, mode: 0o700 });
    certs = copy(join(backupDir, "settings", "tls"), tls);
  }

  let before: string | null = null;
  const old = ["notes.db", "notes.db-wal", "notes.db-shm"].filter((f) => existsSync(join(dataDir, f)));
  if (old.length) {
    before = `${BEFORE_RESTORE}${stamp(now)}`;
    mkdirSync(join(dataDir, before), { mode: 0o700 });
    for (const f of old) renameSync(join(dataDir, f), join(dataDir, before, f));
  }
  renameSync(tmp, file);
  return { pages, files, certs, before };
}

function main() {
  const dataDir = process.env.DATA_DIR ?? "/data";
  const backupDir = process.env.BACKUP_DIR ?? "/backups";
  const [arg] = process.argv.slice(2);
  const list = backups(backupDir);
  if (!arg) {
    console.info(list.length ? "戻せるバックアップ（新しい順）" : `${backupDir} にバックアップがありません`);
    for (const b of list) console.info(`  ${b.name.padEnd(13)}  ${new Date(b.at).toLocaleString("ja-JP")} に取得　${Math.ceil(b.size / 1024)} KB`);
    return;
  }
  const name = arg === "latest" ? list[0]?.name : arg.replace(/^notes-|\.db$/g, "");
  if (!name) throw new Error(`${backupDir} にバックアップがありません`);
  const r = restore({ dataDir, backupDir }, name);
  logFile(logConfig(process.env, dataDir))("info", `[restore] ${name} のバックアップから戻した（${r.pages} ページ）`);
  console.info(`${name} のバックアップから戻しました（${r.pages} ページ、添付 ${r.files} 件を追加${r.certs ? "、証明書も復元" : ""}）`);
  if (r.before) console.info(`戻す前の DB は data/${r.before}/ にあります（バックアップの保存日数、既定では2週間で自動で消えます）`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
