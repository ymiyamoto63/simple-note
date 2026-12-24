import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Db } from "../server/db.ts";
import type { Graph } from "../server/graph.ts";
import { sharepointCopy } from "../server/sharepoint.ts";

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
});
