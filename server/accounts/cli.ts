import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Db } from "../db.ts";
import { logConfig, logFile } from "../ops/log.ts";
import { emailOf } from "./account.ts";
import { hashPassword } from "./password.ts";

/**
 * サーバーの管理者が使う道具。パスワードを忘れた人と、辞めた人のため。動かしたままで使える
 *   docker compose exec notes node server/accounts/cli.ts list
 */
const USAGE = `使い方: node server/accounts/cli.ts <list | reset メールアドレス | remove メールアドレス>
  list    アカウントの一覧
  reset   仮のパスワードに変え、すべてのブラウザからログアウトさせる
  remove  アカウントを消す（書いたページは残る）`;

const dataDir = process.env.DATA_DIR ?? "/data";
const file = join(dataDir, "notes.db");
/** 仮のパスワードを残さないよう、画面に出す文とは別に書く */
const log = logFile(logConfig(process.env, dataDir));
const [command, address] = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!existsSync(file)) fail(`${file} がありません（DATA_DIR を確かめてください）`);
const db = new Db(file);
if (command === "list") {
  for (const m of db.members()) console.info([m.email, m.name, m.department].join("\t"));
} else if ((command === "reset" || command === "remove") && address) {
  const user = db.login(emailOf(address));
  if (!user) fail(`${address} のアカウントはありません`);
  if (command === "remove") {
    db.removeUser(user.id);
    log("info", `[account] 管理者が ${emailOf(address)} のアカウントを削除`);
    console.info(`${address} のアカウントを消しました`);
  } else {
    const password = randomBytes(9).toString("base64url");
    db.setPassword(user.id, await hashPassword(password));
    log("info", `[account] 管理者が ${emailOf(address)} のパスワードを仮の物に変更`);
    console.info(`${address} の仮のパスワード: ${password}\n本人に伝え、ログインした後に右上のアイコンの「プロファイル」で変えてもらってください`);
  }
} else fail(USAGE);
db.sql.close();
