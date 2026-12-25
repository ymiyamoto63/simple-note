import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Db } from "../server/db.ts";
import type { Graph } from "../server/m365/graph.ts";
import { sharepointCopy } from "../server/m365/sharepoint.ts";
import { serverStatus } from "../server/ops/status.ts";

const dir = mkdtempSync(join(tmpdir(), "sp-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("SharePoint への自動コピー", () => {
  it("変わったページだけを書き、改名・削除も反映する", async () => {
    const db = new Db(":memory:");
    const log: string[] = [];
    const bodies = new Map<string, string>();
    const graph = {
      async json(path: string) {
        if (path.startsWith("/sites/") && !path.includes("drives")) return { id: "site1" };
        return { value: [{ id: "d1", name: "軽量ノート" }] };
      },
      async raw(path: string, init: RequestInit) {
        const p = decodeURIComponent(path.replace(/^\/drives\/d1\/root:\//, "").replace(/:\/content$/, ""));
        log.push(`${init.method} ${p}`);
        if (init.method === "PUT") bodies.set(p, typeof init.body === "string" ? init.body : "bin");
        return new Response(null, { status: 200 });
      },
    } as unknown as Graph;
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "files", "a".repeat(32) + ".png"), "x");
    db.addFile("a".repeat(32) + ".png", 1);
    const sp = sharepointCopy(db, graph, { site: "x", library: "軽量ノート" }, dir, { info() {} } as unknown as Console);
    const A = "01JAAAAAAAAAAAAAAAAAAAAAAA";
    const B = "01JBBBBBBBBBBBBBBBBBBBBBBB";
    db.save({ id: A, title: "議事録/1", body: `![](/f/${"a".repeat(32)}.png)`, folder: "会議", pinned: false, createdAt: 0 }, null, "x");
    db.save({ id: B, title: "議事録/1", body: "", folder: "会議", pinned: false, createdAt: 0 }, null, "x");
    expect(await sp.run()).toEqual({ pages: 2, files: 1, removed: 0 });
    expect(log).toEqual(["PUT 会議/議事録_1.md", "PUT 会議/議事録_1 (2).md", "PUT index.md", `PUT attachments/${"a".repeat(32)}.png`]);
    expect(bodies.get("会議/議事録_1.md")).toContain(`![](../attachments/${"a".repeat(32)}.png)`);
    expect(await sp.run()).toEqual({ pages: 0, files: 0, removed: 0 });

    log.length = 0;
    db.save({ id: A, title: "新しい名前", body: "", folder: null, pinned: false, createdAt: 0 }, "1", "x");
    db.trash(B, "x");
    await sp.run();
    expect(log).toEqual(["PUT 新しい名前.md", "DELETE 会議/議事録_1.md", "DELETE 会議/議事録_1 (2).md", "PUT index.md"]);

    // 入れ子のワークスペースはフォルダの入れ子になり、添付への相対パスも深さに合わせる
    log.length = 0;
    db.save({ id: A, title: "新しい名前", body: `![](/f/${"a".repeat(32)}.png)`, folder: "会議/定例", pinned: false, createdAt: 0 }, "2", "x");
    await sp.run();
    expect(log).toEqual(["PUT 会議/定例/新しい名前.md", "DELETE 新しい名前.md", "PUT index.md"]);
    expect(bodies.get("会議/定例/新しい名前.md")).toContain(`![](../../attachments/${"a".repeat(32)}.png)`);

    // 題名の大文字・小文字だけを変えても、書いたばかりのファイルを消さない
    db.save({ id: A, title: "abc", body: "", folder: null, pinned: false, createdAt: 0 }, "3", "x");
    await sp.run();
    log.length = 0;
    db.save({ id: A, title: "ABC", body: "", folder: null, pinned: false, createdAt: 0 }, "4", "x");
    await sp.run();
    expect(log).toEqual(["PUT ABC.md", "PUT index.md"]);

    // OKF にする前に書き出した分は、次の1回で全部書き直す。「index」という題名のページは一覧に場所を譲る
    db.save({ id: A, title: "index", body: "中身", folder: null, pinned: false, createdAt: 0 }, "5", "x");
    db.sql.prepare("UPDATE exports SET path = 'index.md'").run();
    db.set("sp:seq", db.seq);
    db.sql.prepare("DELETE FROM kv WHERE k IN ('sp:format', 'sp:index')").run();
    log.length = 0;
    await sp.run();
    expect(log).toEqual(["PUT index_.md", "DELETE index.md", "PUT index.md"]);
    expect(bodies.get("index_.md")).toMatch(/^---\ntype: ノート\n[\s\S]*中身$/);
    expect(bodies.get("index.md")).toContain("* [index](index_.md)");
    log.length = 0;
    await sp.run();
    expect(log).toEqual([]);
  });

  it("ゴミ箱から完全に消したページと添付は、コピーも消す", async () => {
    const db = new Db(":memory:");
    const log: string[] = [];
    const graph = {
      json: async (path: string) => (path.includes("drives") ? { value: [{ id: "d1", name: "n" }] } : { id: "s" }),
      async raw(path: string, init: RequestInit) {
        log.push(`${init.method} ${decodeURIComponent(path.replace(/^\/drives\/d1\/root:\//, "").replace(/:\/content$/, ""))}`);
        return new Response(null, { status: 200 });
      },
    } as unknown as Graph;
    const sp = sharepointCopy(db, graph, { site: "x", library: "n" }, dir, { info() {} } as unknown as Console);
    const id = "D".repeat(26);
    db.save({ id, title: "機密", body: "", folder: null, pinned: false, createdAt: 0 }, null, "x");
    await sp.run();
    log.length = 0;
    // 次のコピーを待たずに、ゴミ箱へ移してすぐ消す
    db.trash(id, "x");
    db.purgeOne(id);
    db.removeFile("f.xlsx", 0);
    await sp.run();
    expect(log).toEqual(["DELETE 機密.md", "PUT index.md", "DELETE attachments/f.xlsx"]);
    log.length = 0;
    await sp.run();
    expect(log).toEqual([]);
  });

  it("同名のページを保存し直しても名前を変えず、大文字小文字だけの改名で消さない", async () => {
    const db = new Db(":memory:");
    const log: string[] = [];
    const graph = {
      json: async (path: string) => (path.includes("drives") ? { value: [{ id: "d1", name: "n" }] } : { id: "s" }),
      async raw(path: string, init: RequestInit) {
        log.push(`${init.method} ${decodeURIComponent(path.replace(/^\/drives\/d1\/root:\//, "").replace(/:\/content$/, ""))}`);
        return new Response(null, { status: 200 });
      },
    } as unknown as Graph;
    const sp = sharepointCopy(db, graph, { site: "x", library: "n" }, dir, { info() {} } as unknown as Console);
    const base = { folder: null, pinned: false, createdAt: 0 };
    db.save({ ...base, id: "A".repeat(26), title: "memo", body: "" }, null, "x");
    db.save({ ...base, id: "B".repeat(26), title: "memo", body: "" }, null, "x");
    await sp.run();
    log.length = 0;
    db.save({ ...base, id: "B".repeat(26), title: "memo", body: "続き" }, "1", "x");
    await sp.run();
    expect(log).toEqual(["PUT memo (2).md"]);
    log.length = 0;
    db.save({ ...base, id: "A".repeat(26), title: "MEMO", body: "" }, "1", "x");
    await sp.run();
    expect(log).toEqual(["PUT MEMO.md", "PUT index.md"]);
    // 切り詰めた所が絵文字の途中でも止まらない
    db.save({ ...base, id: "C".repeat(26), title: "あ".repeat(119) + "😀", body: "" }, null, "x");
    expect(await sp.run()).toMatchObject({ pages: 1 });
  });

  it("1ページの失敗では止まらず、飛ばしたことを知らせて次の回に試す。つながらない時は全体をやり直す", async () => {
    const db = new Db(":memory:");
    let status = 400;
    const done: string[] = [];
    const graph = {
      json: async (path: string) => (path.includes("drives") ? { value: [{ id: "d1", name: "n" }] } : { id: "s" }),
      async raw(path: string) {
        if (path.includes("bad")) return new Response("だめ", { status });
        if (!path.includes("index.md")) done.push(path); // ページの一覧は別に数えない
        return new Response(null, { status: 200 });
      },
    } as unknown as Graph;
    const sp = sharepointCopy(db, graph, { site: "x", library: "n" }, dir, { info() {}, warn() {} } as unknown as Console);
    const base = { folder: null, pinned: false, createdAt: 0, body: "" };
    db.save({ ...base, id: "A".repeat(26), title: "bad" }, null, "x");
    db.save({ ...base, id: "B".repeat(26), title: "good" }, null, "x");
    expect(await sp.run()).toMatchObject({ pages: 1 });
    const cfg = { dataDir: dir, backupDir: null, keepDays: 0, startedAt: 0, sharepoint: true };
    expect((await serverStatus(db, cfg)).skipped).toMatchObject([{ title: "bad" }]);
    expect((await serverStatus(db, cfg)).warnings.join()).toContain("SharePoint");
    status = 503;
    await expect(sp.run()).rejects.toThrow();
    expect((await serverStatus(db, cfg)).skipped).toHaveLength(1);
    status = 200;
    expect(await sp.run()).toMatchObject({ pages: 1 });
    expect((await serverStatus(db, cfg)).skipped).toEqual([]);
    expect(done).toHaveLength(1);
  });
});
