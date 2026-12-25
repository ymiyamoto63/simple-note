import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { backupJob } from "../server/ops/backup.ts";
import { Db } from "../server/db.ts";
import { removeFile } from "../server/files/remove.ts";
import { settingsText } from "../server/ops/settings.ts";

const dir = mkdtempSync(join(tmpdir(), "bk-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("毎晩のバックアップ", () => {
  it("DB と新しい添付をコピーし、古い DB を消す", () => {
    const data = join(dir, "data");
    const out = join(dir, "backups");
    mkdirSync(join(data, "files"), { recursive: true });
    writeFileSync(join(data, "files", "a.png"), "x");
    const db = new Db(join(data, "notes.db"));
    db.save({ id: "01JBACKUP00000000000000000", title: "t", body: "中身", folder: null, pinned: false, createdAt: 0 }, null, "x");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "notes-2026-11-01.db"), "old");
    const job = backupJob(db, { dir: out, dataDir: data, keepDays: 14, hour: 3, hourlyDays: 0 }, { info() {} } as unknown as Console);
    const now = new Date(2026, 11, 19, 4, 0);
    expect(job.due(new Date(2026, 11, 19, 2, 0))).toBe(false);
    expect(job.due(now)).toBe(true);
    expect(job.run(now)).toEqual({ name: "notes-2026-12-19.db", copied: 1, removed: 1 });
    expect(job.due(now)).toBe(false);
    expect(existsSync(join(out, "files", "a.png"))).toBe(true);
    expect(readdirSync(out).sort()).toEqual(["files", "notes-2026-12-19.db"]);
    const copy = new DatabaseSync(join(out, "notes-2026-12-19.db"));
    expect(copy.prepare("SELECT body FROM pages").get()).toMatchObject({ body: "中身" });
  });

  it("証明書と設定の控えを添え、パスワードは書かない。完全に消した添付はバックアップからも消す", () => {
    const data = join(dir, "data2");
    const out = join(dir, "backups2");
    mkdirSync(join(data, "files"), { recursive: true });
    mkdirSync(join(data, "tls"));
    writeFileSync(join(data, "tls", "ca.key"), "鍵");
    for (const f of ["now.png", "later.png", "keep.png"]) writeFileSync(join(data, "files", f), "x");
    const db = new Db(join(data, "notes.db"));
    const settings = settingsText({ PORT: "8080", HOST_PORT: "80", TLS_HOSTS: "notes.example.co.jp", NOTE_EXPORT_DIR: "/note-export", HOST_NOTE_EXPORT_DIR: "", M365_CLIENT_SECRET: "himitsu" });
    const job = backupJob(db, { dir: out, dataDir: data, keepDays: 14, hour: 3, settings }, { info() {} } as unknown as Console);
    const day = (d: number) => new Date(2026, 11, d, 4, 0);
    job.run(day(19));
    const env = readFileSync(join(out, "settings", "env.txt"), "utf8");
    expect(env).toContain("PORT=80\nTLS_HOSTS=notes.example.co.jp\n# M365_CLIENT_SECRET");
    expect(env).not.toMatch(/himitsu|note-export/);
    expect(readFileSync(join(out, "settings", "tls", "ca.key"), "utf8")).toBe("鍵");
    expect(statSync(join(out, "settings", "tls", "ca.key")).mode & 0o077).toBe(0);

    removeFile(db, data, "now.png", 0, +day(19));
    removeFile(db, data, "later.png", 14 * 86400_000, +day(19));
    job.run(day(20));
    expect(readdirSync(join(out, "files")).sort()).toEqual(["keep.png", "later.png"]);
    job.run(new Date(2027, 0, 3, 4, 0));
    expect(readdirSync(join(out, "files"))).toEqual(["keep.png"]);
  });
});
