import { appendFileSync, chownSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { format } from "node:util";

/**
 * 操作とエラーの記録。画面（docker compose logs）に出す物と同じ行を、DATA_DIR/logs にも残す。
 *   app-YYYY-MM-DD.log     … その日の記録。大きくなったら app-YYYY-MM-DD.2.log、.3.log … と続ける
 * 指定した日数より古い物と、全部で TOTAL を超えた分の古い物は消す。
 */
export type LogConfig = { dir: string; keepDays: number; maxFile?: number; maxTotal?: number };

const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 500 * 1024 * 1024;
const NAME = /^app-(\d{4})-(\d{2})-(\d{2})(?:\.(\d+))?\.log$/;

const two = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const time = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

/** 名前や題名に改行を入れて、別の記録に見せかけられないようにする。続きの行は字下げする */
const oneEntry = (s: string) => s.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").replace(/\n/g, "\n    ");

export type Level = "info" | "warn" | "error";
const MARK: Record<Level, string> = { info: "", warn: "[注意] ", error: "[エラー] " };

export function logFile(cfg: LogConfig) {
  const maxFile = cfg.maxFile ?? MAX_FILE;
  let current = { day: "", part: 1, size: 0 };
  const path = () => join(cfg.dir, `app-${current.day}${current.part > 1 ? `.${current.part}` : ""}.log`);
  const sizeOf = (f: string) => (existsSync(f) ? statSync(f).size : 0);

  /** 日付が変わったか、いっぱいになったら次のファイルへ移り、古い物を片付ける */
  function turn(now: Date) {
    const today = day(now);
    if (current.day === today && current.size < maxFile) return;
    mkdirSync(cfg.dir, { recursive: true, mode: 0o700 });
    if (current.day !== today) current = { day: today, part: 1, size: 0 };
    for (current.size = sizeOf(path()); current.size >= maxFile; current.size = sizeOf(path())) current.part++;
    prune(now);
  }

  function prune(now: Date) {
    const oldest = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - cfg.keepDays));
    const logs = readdirSync(cfg.dir)
      .flatMap((f) => {
        const m = NAME.exec(f);
        return m ? [{ file: join(cfg.dir, f), day: `${m[1]}-${m[2]}-${m[3]}`, part: Number(m[4] ?? 1) }] : [];
      })
      .sort((a, b) => b.day.localeCompare(a.day) || b.part - a.part);
    let total = 0;
    for (const l of logs) {
      total += sizeOf(l.file);
      if (l.file !== path() && (l.day <= oldest || total > (cfg.maxTotal ?? MAX_TOTAL))) rmSync(l.file, { force: true });
    }
  }

  return function write(level: Level, message: string, now = new Date()) {
    try {
      turn(now);
      const line = `${day(now)} ${time(now)} ${MARK[level]}${oneEntry(message)}\n`;
      const file = path();
      const fresh = !existsSync(file);
      appendFileSync(file, line, { mode: 0o600 });
      current.size += Buffer.byteLength(line);
      // 管理者の道具（root で動く）が先に作っても、サーバー（node）が続きを書けるようにする
      if (fresh && process.getuid?.() === 0) {
        const { uid, gid } = statSync(join(cfg.dir, ".."));
        chownSync(cfg.dir, uid, gid);
        chownSync(file, uid, gid);
      }
    } catch {
      // ディスクがいっぱいなどで記録できなくても、ノートは使えるようにしておく
    }
  };
}

/** これ以降の console の出力を、ファイルにも残す */
export function keepConsole(write: ReturnType<typeof logFile>) {
  for (const level of ["info", "warn", "error"] as const) {
    const show = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      show(...args);
      write(level, format(...args));
    };
  }
}

export const logConfig = (env: Record<string, string | undefined>, dataDir: string): LogConfig => ({ dir: join(dataDir, "logs"), keepDays: Math.max(1, Number(env.LOG_KEEP_DAYS || 90) || 90) });
