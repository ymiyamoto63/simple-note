import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { okfText, readOkf } from "../shared/okf.ts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { Db } from "../server/db.ts";
import { folderCopy } from "../server/export/folder-copy.ts";
import { parse } from "../shared/frontmatter.ts";

const root = mkdtempSync(join(tmpdir(), "folder-copy-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function setup() {
  const base = mkdtempSync(join(root, "run-"));
  const data = join(base, "data");
  const dest = join(base, "export");
  mkdirSync(join(data, "files"), { recursive: true });
  const db = new Db(":memory:");
  const job = folderCopy(db, dest, data, { info: vi.fn() });
  return { data, dest, db, job, notes: join(dest, "notes"), attachments: join(dest, "attachments") };
}

describe("指定フォルダへの自動書き出し", () => {
  const page = { id: "01JNOTE0000000000000000000", title: "議事録", body: "", folder: "開発/設計", pinned: false, createdAt: 1 };

  it("Markdown と添付をコピーし、改名・削除を反映しても無関係なファイルを残す", async () => {
    const { data, dest, db, job, notes, attachments } = setup();
    mkdirSync(dest);
    const name = `${"a".repeat(32)}.png`;
    const bytes = Buffer.from([0, 128, 255]);
    writeFileSync(join(data, "files", name), bytes);
    db.addFile(name, bytes.length);
    const body = `![](/f/${name})`;
    db.save({ ...page, body }, null, "編集者");
    const otherId = page.id.toLowerCase();
    db.save({ ...page, id: otherId }, null, "編集者");

    expect(await job.run()).toEqual({ pages: 2, files: 1, removed: 0 });
    const copies = readdirSync(notes).map((file) => ({ file, page: parse(readFileSync(join(notes, file), "utf8")) }));
    const first = copies.find((copy) => copy.page.id === page.id);
    expect(first?.page).toMatchObject({ title: page.title, folder: page.folder, body: `![](../attachments/${name})` });
    expect(copies.some((copy) => copy.page.id === otherId)).toBe(true);
    expect(readFileSync(join(attachments, name))).toEqual(bytes);
    expect(db.page(page.id)?.body).toBe(body);
    expect(await job.run()).toEqual({ pages: 0, files: 0, removed: 0 });
    const index = () => readFileSync(join(dest, "index.md"), "utf8");
    expect(index()).toContain(`(notes/${first?.file})`);

    db.save({ ...page, title: "改名", body }, "1", "編集者");
    db.trash(otherId, "編集者", 0);
    db.purge();
    writeFileSync(join(notes, "keep.md"), "管理外");
    expect(await job.run()).toEqual({ pages: 1, files: 0, removed: 1 });
    const remaining = readdirSync(notes).sort();
    expect(remaining).toEqual(["keep.md", first?.file]);
    expect(index()).toContain(`# 開発/設計\n\n* [改名](notes/${first?.file})\n`);
    expect(index()).not.toContain("議事録");
    expect(okfText(readOkf(readFileSync(join(notes, remaining[1]), "utf8")), "type")).toBe("ノート");
    expect(parse(readFileSync(join(notes, remaining[1]), "utf8")).title).toBe("改名");
    expect(readFileSync(join(attachments, name))).toEqual(bytes);
    db.sql.close();
  });

  it("人が置いた index.md は上書きしない", async () => {
    const { dest, db, job } = setup();
    mkdirSync(dest);
    writeFileSync(join(dest, "index.md"), "手書き");
    db.save(page, null, "編集者");
    expect(await job.run()).toEqual({ pages: 1, files: 0, removed: 0 });
    expect(readFileSync(join(dest, "index.md"), "utf8")).toBe("手書き");
    db.sql.close();
  });

  it("書き出し先を勝手に作らず、失敗した更新を次の実行でやり直す", async () => {
    const { dest, db, job, notes } = setup();
    db.save(page, null, "編集者");
    await expect(job.run()).rejects.toMatchObject({ code: "ENOENT" });
    expect(existsSync(dest)).toBe(false);

    mkdirSync(dest);
    await job.run();
    const [name] = readdirSync(notes);
    const path = join(notes, name);
    const before = readFileSync(path);
    db.save({ ...page, body: "更新後" }, "1", "編集者");
    rmSync(path);
    mkdirSync(path);
    await expect(job.run()).rejects.toThrow();
    expect(readdirSync(notes)).toEqual([name]);
    rmdirSync(path);
    writeFileSync(path, before);

    expect(await job.run()).toEqual({ pages: 1, files: 0, removed: 0 });
    expect(parse(readFileSync(path, "utf8")).body).toBe("更新後");
    db.sql.close();
  });
});
