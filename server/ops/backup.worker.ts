import { parentPort, workerData } from "node:worker_threads";
import { Db } from "../db.ts";
import { backupJob, type BackupWork } from "./backup.ts";

// バックアップを別のスレッドで取る。結果の1行は、記録（log.ts）に残すため本体へ渡す
const { dbFile, cfg } = workerData as BackupWork;
const db = new Db(dbFile);
try {
  const job = backupJob(db, cfg, { info: (line: string) => parentPort?.postMessage(line) });
  if (job.due()) job.run();
} finally {
  db.sql.close();
}
