import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../server/app.ts";
import { Db } from "../server/db.ts";
import type { Mail } from "../server/ops/mail.ts";
import { adminAlert } from "../server/ops/alert.ts";
import { backupJob, backupThread } from "../server/ops/backup.ts";
import { logFile } from "../server/ops/log.ts";
import { backups, restore } from "../server/ops/restore.ts";
import { inspect, type Problem } from "../server/ops/status.ts";
import { signedIn } from "./signIn.ts";

const root = mkdtempSync(join(tmpdir(), "ops-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const quiet = { info() {} };
const HOUR = 3600_000;
const page = (id: string, body: string) => ({ id: `01JOPS000000000000000000${id}`, title: id, body, folder: null, pinned: false, createdAt: 0 });
let n = 0;
function place() {
  const dataDir = join(root, `data${++n}`);
  const backupDir = join(root, `backups${n}`);
  mkdirSync(join(dataDir, "files"), { recursive: true });
  return { dataDir, backupDir, file: join(dataDir, "notes.db") };
}

describe("1時間おきのバックアップ", () => {
  it("変更があった時だけ取り、2週間より古い分を消す", () => {
    const { dataDir, backupDir, file } = place();
    const db = new Db(file);
    const job = backupJob(db, { dir: backupDir, dataDir, keepDays: 14, hour: 3 }, quiet);
    const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
    const take = (t: Date) => (job.due(t) ? job.run(t).name : null);
    db.save(page("A", "1"), null, "佐藤");
    expect(take(at(1, 2))).toBe("notes-2026-12-01-02.db");
    expect(take(at(1, 3))).toBe("notes-2026-12-01.db"); // 毎晩の分は、変更が無くても取る
    expect(take(at(1, 4))).toBeNull();
    db.save(page("B", "1"), null, "佐藤");
    expect(take(at(1, 4, 10))).toBe("notes-2026-12-01-04.db");
    db.save(page("C", "1"), null, "佐藤");
    expect(take(at(1, 4, 50))).toBeNull(); // 同じ時刻台は1回
    expect(take(at(1, 5))).toBe("notes-2026-12-01-05.db");
    mkdirSync(join(dataDir, "before-restore-old"));
    utimesSync(join(dataDir, "before-restore-old"), at(1, 5), at(1, 5));
    take(at(15, 4, 30));
    expect(readdirSync(backupDir).filter((f) => f.endsWith(".db")).sort()).toEqual(["notes-2026-12-01-05.db", "notes-2026-12-15.db"]);
    expect(existsSync(join(dataDir, "before-restore-old"))).toBe(true);
    take(at(16, 4));
    expect(readdirSync(backupDir).filter((f) => f.endsWith(".db")).sort()).toEqual(["notes-2026-12-15.db", "notes-2026-12-16.db"]);
    expect(existsSync(join(dataDir, "before-restore-old"))).toBe(false);
    db.sql.close();
  });

  it("別のスレッドで取り、結果と失敗を本体に伝える", async () => {
    const { dataDir, backupDir, file } = place();
    const db = new Db(file);
    db.save(page("A", "中身"), null, "佐藤");
    const lines: string[] = [];
    const run = backupThread(db, file, { dir: backupDir, dataDir, keepDays: 14, hour: 0 }, { info: (l: string) => void lines.push(l) });
    await Promise.all([run(), run()]); // 重ねて始めない
    expect(lines).toHaveLength(1);
    expect(backups(backupDir)).toHaveLength(1);
    expect(db.get("backup:last")).toMatchObject({ pages: 1 });
    rmSync(backupDir, { recursive: true });
    writeFileSync(backupDir, "フォルダではない");
    await expect(run()).rejects.toThrow();
    expect(db.get("backup:error")).toMatchObject({ message: expect.any(String) });
    db.sql.close();
  });
});

describe("バックアップから戻す", () => {
  it("動いている間は断り、止まっていれば戻して、戻す前の分も残す", () => {
    const { dataDir, backupDir, file } = place();
    writeFileSync(join(dataDir, "files", "a.png"), "画像");
    mkdirSync(join(dataDir, "tls"));
    writeFileSync(join(dataDir, "tls", "ca.key"), "鍵");
    const db = new Db(file);
    db.set("running", true);
    db.save(page("A", "前"), null, "佐藤");
    const job = backupJob(db, { dir: backupDir, dataDir, keepDays: 14, hour: 3 }, quiet);
    job.run(new Date(2026, 11, 24, 3));
    db.save(page("B", "後"), null, "佐藤");
    job.run(new Date(2026, 11, 24, 10));
    db.save(page("C", "もっと後"), null, "佐藤");
    expect(backups(backupDir).map((b) => b.name)).toEqual(["2026-12-24-10", "2026-12-24"]);
    expect(() => restore({ dataDir, backupDir }, "2026-12-24")).toThrow("動いています");
    expect(db.changes(0).pages).toHaveLength(3);
    db.sql.close();

    expect(() => restore({ dataDir, backupDir }, "2026-12-01")).toThrow("ありません");
    expect(() => restore({ dataDir, backupDir }, "../x")).toThrow("ありません");
    writeFileSync(join(backupDir, "notes-2026-12-23.db"), "壊れた");
    expect(() => restore({ dataDir, backupDir }, "2026-12-23")).toThrow();
    rmSync(join(dataDir, "files", "a.png"));
    rmSync(join(dataDir, "tls"), { recursive: true });
    const r = restore({ dataDir, backupDir }, "2026-12-24");
    expect(r).toMatchObject({ pages: 1, files: 1, certs: 1 });
    expect(readFileSync(join(dataDir, "files", "a.png"), "utf8")).toBe("画像");
    const back = new Db(file);
    expect(back.changes(0).pages.map((p) => p.body)).toEqual(["前"]);
    expect(back.get("running")).toBeNull();
    const first = back.epoch;
    expect(first.at).toBe(new Date(2026, 11, 24, 3).getTime());
    back.sql.close();
    const before = new Db(join(dataDir, r.before!, "notes.db"));
    expect(before.changes(0).pages).toHaveLength(3);
    before.sql.close();

    // 同じ分をもう一度戻しても、ブラウザが気付けるように印は変わる。今の DB が壊れていても戻せる
    writeFileSync(file, "壊れた DB");
    restore({ dataDir, backupDir }, "2026-12-24", new Date(2027, 0, 1));
    const again = new Db(file);
    expect(again.epoch.id).not.toBe(first.id);
    expect(again.epoch.at).toBe(first.at);
    again.sql.close();
  });
});

describe("操作の記録", () => {
  it("日ごとに分け、大きくなったら次へ移り、古い物と多すぎる分を消す", () => {
    const dir = join(root, "logs");
    const at = (d: number) => new Date(2026, 11, d, 9, 5, 7);
    const write = logFile({ dir, keepDays: 3, maxFile: 100, maxTotal: 300 });
    write("info", "[login] 佐藤\n2026-12-01 09:00:00 [login] 偽の行\u0007", at(1));
    const text = readFileSync(join(dir, "app-2026-12-01.log"), "utf8");
    expect(text).toBe("2026-12-01 09:05:07 [login] 佐藤\n    2026-12-01 09:00:00 [login] 偽の行\n");
    expect(statSync(join(dir, "app-2026-12-01.log")).mode & 0o077).toBe(0);
    for (let i = 0; i < 3; i++) write("error", "x".repeat(60), at(2));
    expect(readdirSync(dir).sort()).toEqual(["app-2026-12-01.log", "app-2026-12-02.2.log", "app-2026-12-02.log"]);
    logFile({ dir, keepDays: 3, maxFile: 100 })("info", "再起動の後も続きに書く", at(2));
    expect(readFileSync(join(dir, "app-2026-12-02.2.log"), "utf8")).toContain("続きに書く");
    write("info", "y", at(4));
    expect(readdirSync(dir)).not.toContain("app-2026-12-01.log");
    for (let i = 0; i < 12; i++) write("info", "z".repeat(60), at(4));
    const size = readdirSync(dir).reduce((s, f) => s + statSync(join(dir, f)).size, 0);
    expect(size).toBeLessThan(500);
    expect(readdirSync(dir)).not.toContain("app-2026-12-02.log");
  });

  it("ログインの失敗・削除・エラーを残し、パスワードらしい物は残さない", async () => {
    const db = new Db(":memory:");
    const lines: string[] = [];
    const spies = (["info", "warn", "error"] as const).map((l) => vi.spyOn(console, l).mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" "))));
    const errors: string[] = [];
    const server = createApp(db, { broadcast() {} }, root, null, null, null, () => [], (kind, m) => errors.push(`${kind} ${m}`));
    const post = (path: string, body: object) => server.request(path, { method: "POST", body: JSON.stringify(body) });
    await post("/api/accounts", { email: "sato@example.com", password: "himitsu-pass", name: "佐藤" });
    await post("/api/session", { email: "sato@example.com", password: "himitsu-chigau" });
    await post("/api/session", { email: "himitsu-pass", password: "" });
    await post("/api/session", { email: "sato@example.com", password: "himitsu-pass" });
    const app = signedIn(server, db, "鈴木");
    const { id } = page("L", "");
    await app.request(`/api/pages/${id}`, { method: "PUT", body: JSON.stringify({ title: "設計", body: "本文は残さない", baseEtag: null }) });
    await app.request(`/api/pages/${id}`, { method: "DELETE" });
    await app.request(`/api/trash/${id}`, { method: "DELETE" });
    for (let i = 0; i < 25; i++) await app.request("/api/errors", { method: "POST", body: JSON.stringify({ message: `壊れた${i}`, stack: "at x" }) });
    vi.spyOn(db, "listTrash").mockImplementation(() => {
      throw new Error("DB の故障");
    });
    expect((await app.request("/api/trash")).status).toBe(500);
    for (const s of spies) s.mockRestore();
    const all = lines.join("\n");
    expect(all).toMatch(/\[account\] 佐藤 がアカウントを作成[\s\S]*\[login\] 失敗　sato@example.com[\s\S]*形でない入力[\s\S]*\[login\] 佐藤 がログイン/);
    expect(all).toMatch(/鈴木 がページ「設計」（.*）を作成[\s\S]*ゴミ箱へ移動[\s\S]*完全に削除/);
    expect(all).toContain("[error] GET /api/trash");
    expect(all).not.toMatch(/himitsu|本文は残さない/);
    expect(errors.filter((e) => e.startsWith("screen"))).toHaveLength(20);
    expect(errors.at(-1)).toContain("DB の故障");
  });
});

describe("管理者へのメール", () => {
  function setup() {
    const db = new Db(":memory:");
    const sent: Mail[] = [];
    const now: Problem[] = [];
    const state = { fail: false };
    const send = async (m: Mail) => {
      if (state.fail) throw new Error("メールを送れません: 550");
      sent.push(m);
    };
    const start = () => adminAlert(db, { to: "admin@example.com", origin: "https://n:8443", logDir: "data/logs" }, async () => now, send, quiet);
    return { db, sent, now, state, start };
  }

  it("初めにつながったことを知らせ、続く困り事は1日1回、直ったらもう1通", async () => {
    const { sent, now, start } = setup();
    const t = 1_000_000 * HOUR;
    await start().run(t);
    expect(sent.at(-1)!.subject).toContain("つながりました");
    await start().run(t + 1); // 再起動しても繰り返さない
    expect(sent).toHaveLength(1);
    now.push({ key: "disk", text: "空き <1GB>" });
    const a = start();
    await a.run(t + HOUR);
    await a.run(t + 2 * HOUR);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toContain("空き <1GB>");
    expect(sent[1]!.html).toContain("空き &lt;1GB&gt;");
    await a.run(t + 25 * HOUR);
    expect(sent).toHaveLength(3);
    now.length = 0;
    await a.run(t + 27 * HOUR);
    await a.run(t + 28 * HOUR);
    expect(sent).toHaveLength(4);
    expect(sent[3]!.subject).toContain("直りました");
  });

  it("エラーはまとめて送り、送れなかった分は次に送る", async () => {
    const { db, sent, state, start } = setup();
    const a = start();
    const t = 1_000_000 * HOUR;
    await a.run(t);
    a.report("screen", "壊れた");
    a.report("screen", "壊れた");
    state.fail = true;
    await expect(a.run(t + 1)).rejects.toThrow("550");
    const cfg = { dataDir: root, backupDir: null, keepDays: 0, startedAt: 0 };
    expect((await inspect(db, cfg)).problems.map((p) => p.key)).toEqual(["admin-mail"]);
    state.fail = false;
    await a.run(t + 2);
    expect(sent.at(-1)!.text).toMatch(/画面でエラーが起きました（2件）[\s\S]*壊れた/);
    expect((await inspect(db, cfg)).problems).toEqual([]);
    a.report("server", "x");
    await a.run(t + HOUR);
    expect(sent).toHaveLength(2);
    await a.run(t + 7 * HOUR);
    expect(sent).toHaveLength(3);
  });

  it("証明書の期限が近いことを知らせる", async () => {
    const db = new Db(":memory:");
    const days = (d: number, own: boolean) => inspect(db, { dataDir: root, backupDir: null, keepDays: 0, startedAt: 0, cert: () => ({ until: d * 24 * HOUR, own }) }, 0).then((s) => s.problems.map((p) => p.key));
    expect(await days(29, true)).toEqual(["cert"]);
    expect(await days(31, true)).toEqual([]);
    expect(await days(29, false)).toEqual([]);
    expect(await days(13, false)).toEqual(["cert"]);
  });
});

describe("大きすぎる物と、全ページの取得", () => {
  it("上限を超えたら断る", async () => {
    const db = new Db(":memory:");
    const server = createApp(db, { broadcast() {} }, root, null);
    const big = (path: string, size: number, app: { request: (p: string, i: RequestInit) => Response | Promise<Response> } = server, method = "POST") => app.request(path, { method, body: "x".repeat(size) });
    expect((await big("/api/session", 70_000)).status).toBe(413);
    expect((await big("/api/accounts", 70_000)).status).toBe(413);
    expect((await big("/api/session", 1000)).status).toBe(400);
    const app = signedIn(server, db);
    expect((await big(`/api/pages/${page("A", "").id}`, 9_000_000, app, "PUT")).status).toBe(413);
    // 約200万文字までの日本語のページは、これまでどおり保存できる
    const body = JSON.stringify({ title: "長い", body: "あ".repeat(2_000_000), baseEtag: null });
    expect((await app.request(`/api/pages/${page("A", "").id}`, { method: "PUT", body })).status).toBe(200);
    expect((await big("/api/files", 9_000_000, app)).status).toBe(200);
  });

  it("変わるまで同じ物を使い回し、変わったら新しい内容を返す", async () => {
    const db = new Db(":memory:");
    const app = signedIn(createApp(db, { broadcast() {} }, root, null), db);
    db.save(page("A", "1"), null, "佐藤");
    const changes = vi.spyOn(db, "changes");
    const get = async () => {
      const res = await app.request("/api/pages?since=0", { headers: { "accept-encoding": "gzip" } });
      return JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString()) as { pages: { body: string }[]; seq: number };
    };
    await Promise.all([get(), get(), get()]);
    expect(changes).toHaveBeenCalledTimes(1);
    db.save(page("B", "2"), null, "佐藤");
    expect((await get()).pages.map((p) => p.body)).toEqual(["1", "2"]);
    expect(changes).toHaveBeenCalledTimes(2);
  });
});
