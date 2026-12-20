import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { backupJob } from "../server/backup.ts";
import { Db } from "../server/db.ts";

const dir = mkdtempSync(join(tmpdir(), "bk-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("毎晩のバックアップ", () => {
  it("DB と新しい添付をコピーし、古い DB を消す", () => {
    const data = join(dir, "data");
    const out = join(dir, "backups");
    mkdirSync(join(data, "files"), { recursive: true });
    writeFileSync(join(data, "files", "a.png"), "x");
    const db = new Db(join(data, "notes.db"));
    db.save({ id: "01JBACKUP00000000000000000", title: "t", body: "中身", folder: null, tags: [], pinned: false, createdAt: 0 }, null, "x");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "notes-2026-11-01.db"), "old");
    const job = backupJob(db, { dir: out, dataDir: data, keepDays: 14, hour: 3 }, { info() {} } as unknown as Console);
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
});
