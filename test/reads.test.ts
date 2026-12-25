import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { Db } from "../server/db.ts";
import { signedIn } from "./signIn.ts";

const dir = mkdtempSync(join(tmpdir(), "notes-reads-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("読んだ確認: 頼む・押す・取り消す・終える。ページの版は変わらない", async () => {
  const db = new Db(":memory:");
  const sent: unknown[] = [];
  const app = createApp(db, { broadcast: (m) => sent.push(m) }, dir, null);
  const call = (method: string, path: string, user: string, body?: unknown) => signedIn(app, db, user).request(path, { method, body: body ? JSON.stringify(body) : undefined });
  const list = async () => (await (await signedIn(app, db).request("/api/reads")).json()) as { names: string[]; reads: { name: string }[]; by: string }[];
  const id = "01ABCDEFGHJKMNPQRSTVWXYZ00";
  expect((await call("PUT", `/api/reads/${id}`, "佐藤", { names: ["田中"] })).status).toBe(404);
  db.save({ id, title: "規約", body: "本文", folder: null, pinned: false, createdAt: 1 }, null, "佐藤");
  expect((await call("PUT", `/api/reads/${id}`, "佐藤", { names: [] })).status).toBe(400);
  expect((await call("PUT", `/api/reads/${id}/mark`, "田中")).status).toBe(404);
  expect((await call("PUT", `/api/reads/${id}`, "佐藤", { names: ["田中", "鈴木", "田中", 3] })).status).toBe(204);
  await call("PUT", `/api/reads/${id}/mark`, "田中");
  await call("PUT", `/api/reads/${id}/mark`, "田中");
  expect((await list())[0]).toMatchObject({ by: "佐藤", names: ["田中", "鈴木"], reads: [{ name: "田中" }] });
  expect(db.page(id)!.etag).toBe("1");
  expect(sent.at(-1)).toEqual({ type: "reads" });
  await call("DELETE", `/api/reads/${id}/mark`, "田中");
  expect((await list())[0].reads).toEqual([]);
  // ゴミ箱の間は出さず、完全に消せば記録も消える
  await call("PUT", `/api/reads/${id}/mark`, "鈴木");
  db.trash(id, "佐藤");
  expect(await list()).toEqual([]);
  db.purgeOne(id);
  expect(db.sql.prepare("SELECT (SELECT count(*) FROM read_asks) + (SELECT count(*) FROM read_marks) AS n").get()).toEqual({ n: 0 });
});
