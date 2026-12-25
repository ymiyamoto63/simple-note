import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { Db } from "../db.ts";
import { oldPage } from "../http/oldScreens.ts";

const gz = promisify(gzip);

/**
 * 全ページ（初めて開いた端末と、バックアップから戻した後の全員が取りに来る）を、縮めた形で返す。
 * 同じ内容を全員の分だけ作り直すとその間ほかの人を待たせるので、ページが変わるまで1つを使い回す
 */
export function allPages(db: Db) {
  let kept: { key: string; body: Promise<Uint8Array<ArrayBuffer>> } | null = null;
  return () => {
    const key = `${db.epoch.id} ${db.seq}`;
    if (kept?.key !== key) {
      const { pages, ...rest } = db.changes(0);
      kept = { key, body: gz(JSON.stringify({ pages: pages.map(oldPage), ...rest }), { level: 1 }).then((b) => new Uint8Array(b)) };
    }
    return kept.body;
  };
}
