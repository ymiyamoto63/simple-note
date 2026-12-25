import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// 画面のストアを本物のサーバー（createApp）につなぎ、送信の失敗から立ち直れるかを確かめる
const toasts = vi.hoisted(() => {
  const list: string[] = [];
  const kv = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  g.addEventListener = () => {};
  g.window = { dispatchEvent: (e: CustomEvent<{ text: string }>) => list.push(e.detail.text) };
  g.document = { visibilityState: "visible" };
  g.location = { href: "http://x/", protocol: "http:", host: "x" };
  g.WebSocket = class {};
  Object.defineProperty(g, "localStorage", { configurable: true, value: { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => kv.set(k, v) } });
  Object.defineProperty(g, "navigator", { configurable: true, value: { onLine: true } });
  return list;
});
const saved = vi.hoisted(() => ({ pages: [] as unknown[], outbox: [] as unknown[] }));
vi.mock("../src/kit/idb", () => ({ getAll: async (s: "pages" | "outbox") => saved[s], kvGet: async () => undefined, put: vi.fn(), del: vi.fn(), kvSet: vi.fn() }));
vi.mock("../src/store/search", () => ({ indexDocs: vi.fn(), removeDocs: vi.fn() }));

import { createApp } from "../server/app.ts";
import { Db } from "../server/db.ts";
import { signedIn } from "./signIn.ts";

const dir = mkdtempSync(join(tmpdir(), "outbox-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let db: Db;
let down = false;
/** サーバーには届くが、返事が返ってこない */
let mute = false;
let store: typeof import("../src/store");
let uploads: typeof import("../src/features/files/domain/uploads");
const settled = () => vi.waitFor(() => expect(store.state.saveState).not.toBe("pending"), { timeout: 4000, interval: 20 });
const sent = () => vi.waitFor(() => expect(store.state.outbox.size).toBe(0), { timeout: 4000, interval: 20 });

async function start() {
  vi.resetModules();
  uploads = await import("../src/features/files/domain/uploads");
  store = await import("../src/store");
  await store.boot();
}

beforeEach(async () => {
  saved.pages = [];
  saved.outbox = [];
  toasts.length = 0;
  down = mute = false;
  db = new Db(":memory:");
  const app = signedIn(createApp(db, { broadcast() {} }, dir, null), db);
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (down) throw new TypeError("Failed to fetch");
    const res = await app.request(`http://x${path}`, init);
    if (mute && init.method === "PUT") throw new TypeError("Failed to fetch");
    return res;
  });
  await start();
});

describe("送信の失敗から立ち直る", () => {
  it("他の人が削除したページに書いた分は、ページを元に戻して保存する", async () => {
    const p = store.createPage({ title: "議事録", body: "最初" });
    await sent();
    db.trash(p.id, "鈴木");
    store.editPage(p.id, { body: "最初\n大事な追記" });
    await sent();
    expect(db.page(p.id)).toMatchObject({ title: "議事録", body: "最初\n大事な追記" });
    expect(db.listTrash()).toEqual([]);
    expect(db.versions(p.id)).toHaveLength(1);
    expect(toasts.join()).toContain("元に戻しました");
  });

  it("自動の書き換えだけなら、他の人が削除したページは消えたままにする", async () => {
    const p = store.createPage({ title: "古いページ", body: "x" });
    await sent();
    db.trash(p.id, "鈴木");
    store.editPage(p.id, { folder: "別の場所" }, { auto: true });
    await sent();
    expect(db.page(p.id)).toBeNull();
    expect(store.state.pages.has(p.id)).toBe(false);
  });

  it("通信が切れている間の削除は、つながった時に届く。消す前の編集も残る", async () => {
    const p = store.createPage({ title: "消す", body: "x" });
    await sent();
    down = true;
    store.editPage(p.id, { body: "消す直前の編集" });
    await store.deletePage(p.id);
    expect(store.state.pages.has(p.id)).toBe(false);
    expect(store.unsavedPages()).toMatchObject([{ title: "消す", canOpen: false }]);
    await store.pull();
    down = false;
    await store.pull(); // 届く前に同期しても、消したページは戻ってこない
    expect(store.state.pages.has(p.id)).toBe(false);
    store.retrySave();
    await sent();
    expect(db.page(p.id)).toBeNull();
    expect(db.restore(p.id)?.body).toBe("消す直前の編集");
  });

  it("届いていない削除は、通信が切れたままでも元に戻せる", async () => {
    const p = store.createPage({ title: "間違えて消す", body: "x" });
    await sent();
    down = true;
    await store.deletePage(p.id);
    expect(await store.restorePage(p.id)).toBe(p.id);
    expect(store.state.pages.get(p.id)?.body).toBe("x");
    down = false;
    store.retrySave();
    expect(store.state.outbox.size).toBe(0);
    expect(db.page(p.id)?.body).toBe("x");
  });

  it("大きすぎるページがあっても、他のページは保存される。小さくすれば保存できる", async () => {
    const big = store.createPage({ title: "大きい", body: "x" });
    const small = store.createPage({ title: "小さい", body: "y" });
    await sent();
    store.editPage(big.id, { body: "あ".repeat(2_200_000) });
    store.editPage(small.id, { body: "普通の追記" });
    await settled();
    expect(db.page(small.id)?.body).toBe("普通の追記");
    expect(store.state.saveState).toBe("error");
    expect(store.unsavedPages()).toMatchObject([{ id: big.id, stuck: true, reason: expect.stringContaining("大きすぎ") }]);
    store.editPage(big.id, { body: "分けた" });
    await sent();
    expect(db.page(big.id)?.body).toBe("分けた");
  });

  it("添付のアップロード中は送らず、別のページへ移った後に終わっても反映する", async () => {
    const url = `blob:http://x/${crypto.randomUUID()}`;
    const done = uploads.startUpload(url);
    const p = store.createPage({ title: "図", body: `![図](${url})` });
    await new Promise((r) => setTimeout(r, 1000));
    expect(db.page(p.id)).toBeNull();
    store.replaceInPage(p.id, `![図](${url})`, "![図](/f/$&.png)");
    done();
    await sent();
    expect(db.page(p.id)?.body).toBe("![図](/f/$&.png)");
  });

  it("アップロードの途中で閉じたページは、次に開いた時に失敗の印を付けて保存する", async () => {
    const p = store.createPage({ title: "図", body: "x" });
    await sent();
    const page = { ...db.page(p.id)!, body: `![図](blob:http://x/${crypto.randomUUID()})\n\`[例](blob:abc)\`` };
    saved.pages = [page];
    saved.outbox = [{ id: p.id, baseEtag: page.etag, baseTitle: "図", baseBody: "x", rev: 1 }];
    await start();
    await sent();
    expect(db.page(p.id)?.body).toBe("<!-- アップロード失敗: 図 (途中で画面が閉じられました) -->\n`[例](blob:abc)`");
  });

  it("サーバーがバックアップから戻ったら、その後に書いたページは送り直し、残りはサーバーに合わせる", async () => {
    const old = store.createPage({ title: "前からある", body: "一" });
    const purged = store.createPage({ title: "消えたはず", body: "x" });
    await sent();
    await store.pull();
    const at = Date.now() + 5;
    await new Promise((r) => setTimeout(r, 20));
    store.editPage(old.id, { body: "二" });
    const fresh = store.createPage({ title: "後から書いた", body: "助けたい" });
    await sent();
    await store.pull();

    // バックアップの時点（old は「一」、purged と fresh は無い）に戻す
    db.sql.prepare("DELETE FROM pages WHERE id IN (?, ?)").run(purged.id, fresh.id);
    db.sql.prepare("UPDATE pages SET body = '一' WHERE id = ?").run(old.id);
    db.set("epoch", { id: "restored", at });
    await store.pull();
    await sent();
    expect(store.state.pages.get(old.id)?.body).toBe("一");
    expect(store.state.pages.has(purged.id)).toBe(false);
    expect(db.page(purged.id)).toBeNull();
    expect(db.page(fresh.id)?.body).toBe("助けたい");
    expect(toasts.join()).toContain("1ページを送り直します");
  });
});

describe("他の人の変更との行き違い", () => {
  const other = (id: string, patch: Partial<{ title: string; body: string; folder: string | null }>) => {
    const p = db.page(id)!;
    expect(db.save({ ...p, ...patch }, p.etag, "鈴木").ok).toBe(true);
  };

  it("書いている間に他の人が移したワークスペースを、元に戻さない", async () => {
    const p = store.createPage({ title: "a", body: "x", folder: "前" });
    await sent();
    other(p.id, { folder: "新" });
    store.editPage(p.id, { body: "x\ny" });
    await sent();
    expect(db.page(p.id)).toMatchObject({ body: "x\ny", folder: "新" });
    // 自分が移した時は、自分の方を残す
    other(p.id, { body: "x\ny\nz" });
    store.editPage(p.id, { folder: "自分" });
    await sent();
    expect(db.page(p.id)).toMatchObject({ body: "x\ny\nz", folder: "自分" });
  });

  it("返事だけが届かなかった保存を、自分とのぶつかり合いにしない", async () => {
    const p = store.createPage({ title: "a", body: "1行目" });
    await sent();
    mute = true;
    store.editPage(p.id, { body: "1行目を書きかけ" });
    store.saveNow();
    await vi.waitFor(() => expect(db.page(p.id)!.body).toBe("1行目を書きかけ"));
    await vi.waitFor(() => expect(store.state.outbox.get(p.id)?.lost).toHaveLength(2));
    mute = false;
    store.editPage(p.id, { body: "1行目を書きかけて、続きも書いた" });
    await sent();
    expect(db.page(p.id)!.body).toBe("1行目を書きかけて、続きも書いた");
  });

  it("つながらない時に相手の版を選んでも、自分の版を捨てない", async () => {
    const p = store.createPage({ title: "a", body: "元" });
    await sent();
    other(p.id, { body: "相手" });
    store.editPage(p.id, { body: "自分" });
    await vi.waitFor(() => expect(store.state.outbox.get(p.id)?.conflict).toBeTruthy(), { timeout: 4000 });
    down = true;
    await store.chooseVersion(p.id, "theirs");
    expect(store.state.pages.get(p.id)!.body).toBe("自分");
    expect(store.state.outbox.get(p.id)?.conflict).toBeTruthy();
    // 選ぶまでの間に相手がさらに書いていたら、新しい方になる
    down = false;
    other(p.id, { body: "相手の続き" });
    await store.chooseVersion(p.id, "theirs");
    await sent();
    expect(db.page(p.id)!.body).toBe("相手の続き");
    expect(db.versions(p.id).map((v) => db.version(p.id, v.id)!.body)).toContain("自分");
  });

  it("自動の書き換えだけがぶつかったら、選ばせずに相手の版を使い、こちらの版は履歴に残す", async () => {
    const p = store.createPage({ title: "a", body: "[旧](/p/1)" });
    await sent();
    other(p.id, { body: "[旧](/p/1) 相手の追記" });
    store.editPage(p.id, { body: "[新](/p/1)" }, { auto: true });
    await sent();
    expect(store.state.pages.get(p.id)!.body).toBe("[旧](/p/1) 相手の追記");
    expect(db.page(p.id)).toMatchObject({ body: "[旧](/p/1) 相手の追記", updatedBy: "鈴木" });
    expect(db.versions(p.id).map((v) => db.version(p.id, v.id)!.body)).toContain("[新](/p/1)");
  });

  it("続けて履歴から戻しても、戻す前の版が履歴に残る", async () => {
    const p = store.createPage({ title: "a", body: "1" });
    await sent();
    for (const body of ["2", "1"]) {
      store.restoreFromHistory(p.id, "a", body);
      await sent();
    }
    expect(db.versions(p.id).map((v) => db.version(p.id, v.id)!.body).sort()).toEqual(["1", "2"]);
  });

  it("保存と行き違いに届いた古い版で、書いた内容を戻さない", async () => {
    const p = store.createPage({ title: "a", body: "1" });
    await sent();
    other(p.id, { title: "b" });
    // 取り込みの返事が、保存より後に届く
    const real = fetch;
    let release = () => {};
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      const res = await real(path, init);
      if (path.startsWith("/api/pages?")) await new Promise<void>((r) => (release = r));
      return res;
    });
    const pulling = store.pull();
    store.editPage(p.id, { body: "1\n2" });
    await sent();
    release();
    await pulling;
    expect(store.state.pages.get(p.id)).toMatchObject({ title: "b", body: "1\n2" });
  });

  it("できなかった「元に戻す」は、つながってからやり直せる", async () => {
    let ok = false;
    const done = vi.fn();
    store.recordUndo({ undo: () => (ok ? done() : Promise.reject(new TypeError("Failed to fetch"))), redo() {} });
    expect(await store.undo()).toBe(false);
    expect(toasts.join()).toContain("できませんでした");
    ok = true;
    expect(await store.undo()).toBe(true);
    expect(done).toHaveBeenCalledOnce();
  });
});
