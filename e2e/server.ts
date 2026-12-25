import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// E2E 用に、空の一時フォルダをデータにして本体（server/main.ts）を http だけで起動する。
// 本番の data/ には触れない。画面は事前に `npm run build` した dist/ を使う
const dir = mkdtempSync(join(tmpdir(), "light-notes-e2e-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  HTTPS: "0",
  PORT: process.env.E2E_PORT ?? "8790",
  DATA_DIR: join(dir, "data"),
  BACKUP_DIR: join(dir, "backups"),
  BACKUP_KEEP_DAYS: "0",
  STATIC_DIR: join(import.meta.dirname, "..", "dist"),
});
delete process.env.NOTE_EXPORT_DIR;

await import("../server/main.ts");
