import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { backupJob } from "../server/ops/backup.ts";
import { Db } from "../server/db.ts";
import { signedIn } from "./signIn.ts";
import { serverStatus } from "../server/ops/status.ts";

const root = mkdtempSync(join(tmpdir(), "restore-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const quiet = { info() {} } as unknown as Console;
const page = (id: string, body: string) => ({ id: `01JRESTORE000000000000000${id}`, title: id, body, folder: null, pinned: false, createdAt: 0 });
const NOW = new Date(2026, 11, 24, 4, 0);

it("README の手順で戻すと、ページ・履歴・ゴミ箱・添付がバックアップの時点に戻る", async () => {
  const data = join(root, "data");
  const out = join(root, "backups");
  mkdirSync(join(data, "files"), { recursive: true });
  const file = `${"a".repeat(32)}.png`;
  writeFileSync(join(data, "files", file), "画像");
  const db = new Db(join(data, "notes.db"));
  const first = db.save(page("A", "最初"), null, "佐藤", 1000);
  db.save(page("A", "書き直し"), first.ok ? first.page.etag : null, "鈴木", 2000);
  db.save(page("B", "消した"), null, "佐藤", 1000);
  db.trash(page("B", "").id, "佐藤", Date.now());
  const before = db.epoch.id;
  const res = backupJob(db, { dir: out, dataDir: data, keepDays: 14, hour: 3 }, quiet).run(NOW);
  expect(db.get("backup:last")).toMatchObject({ pages: 1 });
  db.save(page("C", "バックアップの後"), null, "佐藤");
  db.sql.close();

  // サーバーのデータが失われた
  rmSync(data, { recursive: true });
  mkdirSync(join(data, "files"), { recursive: true });
  copyFileSync(join(out, res.name), join(data, "notes.db"));
  copyFileSync(join(out, "files", file), join(data, "files", file));

  const back = new Db(join(data, "notes.db"));
  const app = signedIn(createApp(back, { broadcast() {} }, data, null), back);
  const all = await (await app.request("/api/pages?since=0")).json();
  expect(all.pages.map((p: { body: string }) => p.body)).toEqual(["書き直し"]);
  expect(all.epoch).toEqual({ id: expect.any(String), at: NOW.getTime() });
  expect(all.epoch.id).not.toBe(before);
  expect(back.versions(page("A", "").id)).toHaveLength(1);
  expect(back.listTrash()).toHaveLength(1);
  expect(await (await app.request(`/f/${file}`)).text()).toBe("画像");
  back.sql.close();
});

it("失敗したら理由を残し、次の回でやり直して消す", async () => {
  const data = join(root, "data2");
  const out = join(root, "backups2");
  mkdirSync(join(data, "files", "壊れた添付"), { recursive: true }); // ファイルとして読めない
  const db = new Db(join(data, "notes.db"));
  const job = backupJob(db, { dir: out, dataDir: data, keepDays: 14, hour: 3, hourlyDays: 0 }, quiet);
  const cfg = { dataDir: data, backupDir: out, keepDays: 14, startedAt: NOW.getTime() };
  expect(() => job.run(NOW)).toThrow();
  expect(job.due(NOW)).toBe(true);
  expect((await serverStatus(db, cfg, NOW.getTime())).warnings).toContain("バックアップに失敗しています");
  rmSync(join(data, "files", "壊れた添付"), { recursive: true });
  job.run(NOW);
  expect(job.due(NOW)).toBe(false);
  expect((await serverStatus(db, cfg, NOW.getTime())).backup).toMatchObject({ error: null, last: { at: NOW.getTime() } });
  expect(readFileSync(join(out, "notes-2026-12-24.db")).length).toBeGreaterThan(0);
  const later = NOW.getTime() + 49 * 3600_000;
  expect((await serverStatus(db, cfg, later)).warnings).toContain("バックアップが2日以上取れていません");
  expect((await serverStatus(db, { ...cfg, startedAt: later }, later)).warnings).not.toContain("バックアップが2日以上取れていません");
  db.sql.close();
});
