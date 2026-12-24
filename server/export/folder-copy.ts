import { createHash, randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { relativeAttachmentLinks, serialize } from "../../shared/frontmatter.ts";
import { INDEX_MARK, okfDescription, okfIndex } from "../../shared/okf.ts";
import type { Db } from "../db.ts";

const noteName = (id: string) => `note-${createHash("sha256").update(id).digest("hex")}.md`;
const notePattern = /^note-[0-9a-f]{64}\.md$/;

async function fileNames(dir: string) {
  try {
    await mkdir(dir);
  } catch (e) {
    if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
  }
  if (!(await lstat(dir)).isDirectory()) throw new Error(`書き出し先がディレクトリではありません: ${dir}`);
  return new Set((await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name));
}

async function publish(path: string, write: (tmp: string) => Promise<void>) {
  const tmp = join(dirname(path), `note-tmp-${randomUUID()}.tmp`);
  try {
    await write(tmp);
    await rename(tmp, path);
  } catch (e) {
    try {
      await rm(tmp, { force: true });
    } catch (cleanupError) {
      throw new AggregateError([e, cleanupError], `書き出しと一時ファイルの削除に失敗しました: ${path}`);
    }
    throw e;
  }
}

export function folderCopy(db: Db, dir: string, dataDir: string, log: Pick<Console, "info"> = console) {
  const notesDir = join(dir, "notes");
  const attachmentsDir = join(dir, "attachments");
  const filesDir = join(dataDir, "files");
  let since = 0;
  let running = false;

  /** OKF の一覧。人が置いた index.md があれば触らない */
  async function writeIndex() {
    const path = join(dir, "index.md");
    const old = await readFile(path, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (old !== null && !old.includes(INDEX_MARK)) {
      if (since === 0) log.info(`[folder-copy] ${path} は別に作られたファイルなので、一覧を書きません`);
      return;
    }
    const text = okfIndex(db.pageHeads().map((p) => ({ path: `notes/${noteName(p.id)}`, title: p.title, workspace: p.folder, description: okfDescription(p.body) })));
    if (text !== old) await publish(path, (tmp) => writeFile(tmp, text));
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      // マウントの指定ミスを隠さないよう、書き出し先のルートは作成しない。
      const notes = await fileNames(notesDir);
      const attachments = await fileNames(attachmentsDir);
      let files = 0;
      for (const entry of await readdir(filesDir, { withFileTypes: true })) {
        if (!entry.isFile() || attachments.has(entry.name)) continue;
        await publish(join(attachmentsDir, entry.name), (tmp) => copyFile(join(filesDir, entry.name), tmp));
        files++;
      }

      for (const name of attachments) {
        // 人が置いたファイルには触らない。アプリで完全に消した添付だけを消す
        if (db.isRemovedFile(name)) await rm(join(attachmentsDir, name), { force: true });
      }

      const target = db.seq;
      const rows = db.sql.prepare("SELECT id, seq FROM pages WHERE deleted_at IS NULL").all() as { id: string; seq: number }[];
      let pages = 0;
      for (const { id, seq } of rows) {
        const name = noteName(id);
        const known = notes.delete(name);
        if (known && seq <= since) continue;
        const page = db.page(id);
        if (!page) continue; // コピー中にゴミ箱へ移された場合は次回に反映
        const text = serialize({ ...page, body: relativeAttachmentLinks(page.body, "../attachments/") });
        await publish(join(notesDir, name), (tmp) => writeFile(tmp, text));
        pages++;
      }

      let removed = 0;
      for (const name of notes) {
        if (!notePattern.test(name)) continue;
        await rm(join(notesDir, name), { force: true });
        removed++;
      }
      if (pages || removed || since === 0) await writeIndex();
      since = target;
      if (pages || files || removed) log.info(`[folder-copy] ${pages} ページ・${files} 添付をコピー、${removed} ページを削除`);
      return { pages, files, removed };
    } finally {
      running = false;
    }
  }

  return { run };
}
