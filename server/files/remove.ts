import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db.ts";

/**
 * 添付を完全に消す。書き出し先（SharePoint・指定フォルダ）とバックアップの分は、それぞれの次の回に消える。
 * keepBackupMs は、バックアップには残しておく長さ（ゴミ箱の期限で消えた分は、その頃の DB から戻せるようにする）
 */
export function removeFile(db: Db, dataDir: string, name: string, keepBackupMs = 0, now = Date.now()) {
  rmSync(join(dataDir, "files", name), { force: true });
  db.removeFile(name, now + keepBackupMs);
}
