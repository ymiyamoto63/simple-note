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
import { buildTree, byPlace } from "../src/note/workspace";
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
    await store.settleConflict(p.id, ["theirs"]);
    expect(store.state.pages.get(p.id)!.body).toBe("自分");
    expect(store.state.outbox.get(p.id)?.conflict).toBeTruthy();
    // 選ぶまでの間に相手がさらに書いていたら、新しい方になる
    down = false;
    other(p.id, { body: "相手の続き" });
    await store.settleConflict(p.id, ["theirs"]);
    await sent();
    expect(db.page(p.id)!.body).toBe("相手の続き");
    expect(db.versions(p.id).map((v) => db.version(p.id, v.id)!.body)).toContain("自分");
  });

  it("ぶつかった所ごとに選べて、ほかの行には両方の変更が入る", async () => {
    const p = store.createPage({ title: "a", body: "1\n\n2\n\n3\n\n4\n\n5" });
    await sent();
    other(p.id, { title: "b", body: "1相手\n\n2相手\n\n3相手\n\n4\n\n5相手" });
    store.editPage(p.id, { body: "1自分\n\n2自分\n\n3自分\n\n4自分\n\n5" });
    await vi.waitFor(() => expect(store.state.outbox.get(p.id)?.conflict).toBeTruthy(), { timeout: 4000 });
    await store.settleConflict(p.id, ["mine", "theirs", "both"]);
    await sent();
    expect(db.page(p.id)).toMatchObject({ title: "b", body: "1自分\n\n2相手\n\n3相手\n3自分\n\n4自分\n\n5相手" });
    const past = db.versions(p.id).map((v) => db.version(p.id, v.id)!.body);
    expect(past).toContain("1自分\n\n2自分\n\n3自分\n\n4自分\n\n5");
    expect(past).toContain("1相手\n\n2相手\n\n3相手\n\n4\n\n5相手");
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

describe("ページの並べ替えと移動", () => {
  const order = (folder: string | null) => [...store.state.pages.values()].filter((p) => p.folder === folder).sort(byPlace).map((p) => p.title).join("");
  const make = async (titles: string, folder: string) => {
    const ids = [...titles].map((title) => store.createPage({ title, folder }).id);
    await sent();
    return ids as [string, string, string];
  };

  it("並べ替えても、書いた人と更新日時は変わらず、ほかの端末にも同じ順で届く", async () => {
    const [a, , c] = await make("ABC", "開発");
    db.save({ ...db.page(a)!, body: "佐藤の分" }, db.page(a)!.etag, "佐藤", 5000);
    await store.pull();
    store.movePages([c], "開発", { id: a, after: true });
    expect(order("開発")).toBe("ACB");
    await sent();
    expect(db.page(a)).toMatchObject({ updatedBy: "佐藤", updatedAt: 5000, body: "佐藤の分" });
    await start();
    expect(order("開発")).toBe("ACB");
    store.resetOrder("開発");
    expect(order("開発")).toBe("ABC");
  });

  it("別のワークスペースの好きな位置へ移せ、取り消すと元の位置に戻る", async () => {
    const [a, b, c] = await make("ABC", "開発");
    const [x] = await make("XYZ", "総務");
    store.movePages([c], "開発", { id: a, after: false });
    store.movePages([x], "開発", { id: b, after: false });
    expect(order("開発")).toBe("CAXB");
    await store.undo();
    expect([order("開発"), order("総務")]).toEqual(["CAB", "XYZ"]);
    // 位置を決めずに移すと、前の置き場所での位置は持ち込まない
    store.movePages([c], "総務");
    expect(order("総務")).toBe("CXYZ");
    expect(store.state.pages.get(c)?.position).toBeNull();
    store.renameWorkspace("開発", "技術");
    await sent();
    expect(db.page(c)).toMatchObject({ folder: "総務", position: null });
  });

  it("並べ替えと、ほかの人の書き込みが重なっても両方残る", async () => {
    const [a, , c] = await make("ABC", "開発");
    db.save({ ...db.page(c)!, body: "鈴木の追記" }, db.page(c)!.etag, "鈴木");
    store.movePages([c], "開発", { id: a, after: false });
    await sent();
    expect(db.page(c)).toMatchObject({ body: "鈴木の追記", updatedBy: "鈴木", position: expect.any(Number) });
  });

  it("位置の列が無い以前の DB も、中身を保って開ける", () => {
    const file = join(dir, "old.db");
    const old = new Db(file);
    old.save({ id: "01JORDER000000000000000000", title: "t", body: "", folder: null, pinned: false, createdAt: 1 }, null, "x");
    old.sql.exec("ALTER TABLE pages DROP COLUMN position; ALTER TABLE workspaces DROP COLUMN position; ALTER TABLE workspaces DROP COLUMN notebook");
    old.sql.close();
    const opened = new Db(file);
    expect(opened.page("01JORDER000000000000000000")).toMatchObject({ title: "t", position: null });
    opened.sql.close();
  });

  it("位置を送ってこない以前の画面の保存では並びを保ち、別の所へ移した時は忘れる", () => {
    const old = { id: "01JORDER000000000000000000", title: "t", body: "", folder: "開発", pinned: false, createdAt: 1 };
    db.save({ ...old, position: 3 }, null, "x");
    db.save({ ...old, body: "続き" }, "1", "x");
    expect(db.page(old.id)?.position).toBe(3);
    db.save({ ...old, folder: "総務" }, "2", "x");
    expect(db.page(old.id)?.position).toBeNull();
  });
});

describe("空のワークスペース", () => {
  const kept = () => db.changes(0).workspaces;
  const delivered = () => vi.waitFor(() => expect([store.state.workspaceChanges.size, store.state.outbox.size]).toEqual([0, 0]), { timeout: 4000, interval: 20 });

  it("ページを作らずに追加でき、開き直しても残る", async () => {
    expect(store.addWorkspace("開発/設計")).toBe(true);
    expect(store.addWorkspace("開発")).toBe(false);
    await delivered();
    expect(store.state.saveState).toBe("saved");
    expect(store.state.pages.size).toBe(0);
    await start();
    expect(store.workspaces()).toEqual(["開発", "開発/設計"]);
  });

  it("最後のページを移しても消しても残る", async () => {
    const a = store.createPage({ title: "A", folder: "開発" });
    const b = store.createPage({ title: "B", folder: "営業" });
    await delivered();
    store.movePages([a.id], null);
    await store.deletePage(b.id);
    await delivered();
    await start();
    expect(store.workspaces().sort()).toEqual(["営業", "開発"].sort());
  });

  it("名前の変更と削除では、空の入れ子も一緒に動き、前の名前は残らない", async () => {
    const p = store.createPage({ title: "A", folder: "開発" });
    store.addWorkspace("開発/設計/API");
    await delivered();
    store.renameWorkspace("開発", "技術");
    await delivered();
    expect(kept()).toEqual(["技術", "技術/設計", "技術/設計/API"]);
    store.deleteWorkspace("技術/設計");
    await delivered();
    expect(kept()).toEqual(["技術", "技術/API"]);
    await store.undo();
    await delivered();
    expect(kept()).toEqual(["技術", "技術/設計", "技術/設計/API"]);
    store.deleteWorkspace("技術");
    await delivered();
    expect(kept()).toEqual(["設計", "設計/API"]);
    expect(db.page(p.id)?.folder).toBeNull();
  });

  it("つながらない間の追加は、つながった時に届き、ほかの人の一覧と合わさる", async () => {
    down = true;
    store.addWorkspace("総務");
    await vi.waitFor(() => expect(store.unsavedPages()).toHaveLength(1));
    db.changeWorkspaces(["営業"], []);
    down = false;
    await store.pull();
    expect(store.workspaces().sort()).toEqual(["営業", "総務"].sort());
    store.saveNow();
    await delivered();
    expect(kept()?.sort()).toEqual(["営業", "総務"].sort());
  });

  it("ほかの人の名前の変更中に、前の場所のページを書いても、前の名前は戻らない", () => {
    const id = "01JKEPT0000000000000000000";
    const input = { id, title: "t", body: "a", folder: "開発", pinned: false, createdAt: 1 };
    db.save(input, null, "佐藤");
    db.changeWorkspaces(["技術"], ["開発"]);
    db.save({ ...input, body: "b" }, "1", "鈴木");
    expect(kept()).toEqual(["技術"]);
    db.save({ ...input, body: "b", folder: "技術" }, "2", "佐藤");
    const { seq } = db;
    expect(db.changes(seq - 1).workspaces).toBeUndefined();
    expect(kept()).toEqual(["技術"]);
  });

  it("覚え始める前の DB では、今ページのある所から始める", () => {
    const file = join(dir, "old-ws.db");
    const old = new Db(file);
    old.save({ id: "01JKEPT0000000000000000001", title: "t", body: "", folder: "開発/設計", pinned: false, createdAt: 1 }, null, "x");
    old.sql.exec("DROP TABLE workspaces; DELETE FROM kv WHERE k = 'workspacesSeq'");
    const { seq } = old;
    old.sql.close();
    const opened = new Db(file);
    expect(opened.changes(seq).workspaces).toEqual(["開発", "開発/設計"]); // 前から使っている端末にも届く
    opened.sql.close();
  });
});

describe("ワークスペースの並べ替え", () => {
  const delivered = () => vi.waitFor(() => expect(store.hasUnsent()).toBe(false), { timeout: 4000, interval: 20 });
  /** 画面に出る順。入れ子はかっこの中 */
  const shown = () => {
    type Nodes = ReturnType<typeof buildTree>["roots"];
    const text = (nodes: Nodes): string => nodes.map((n) => n.name + (n.children.length ? `(${text(n.children)})` : "")).join(" ");
    return text(buildTree(store.state.pages.values(), store.state.workspaces, store.state.workspaceOrder).roots);
  };

  it("同じ段の中で並べ替え、開き直しても、ほかの端末でも同じ順になる", async () => {
    for (const ws of ["A", "B/x", "B/y", "C"]) store.addWorkspace(ws);
    store.moveWorkspace("C", null, { id: "A", after: false });
    store.moveWorkspace("B/y", "B", { id: "B/x", after: false });
    expect(shown()).toBe("C A B(y x)");
    await delivered();
    await start();
    expect(shown()).toBe("C A B(y x)");
    store.resetWorkspaceOrder(null);
    expect(shown()).toBe("A B(y x) C");
    await store.undo();
    expect(shown()).toBe("C A B(y x)");
  });

  it("別の段の好きな位置へ中身ごと移せ、取り消せる。同じ名前がある所へは移さない", async () => {
    for (const ws of ["A", "B/x", "B/y", "C/z", "x"]) store.addWorkspace(ws);
    const p = store.createPage({ title: "P", folder: "C/z" });
    expect(store.moveWorkspace("C", "B", { id: "B/y", after: false })).toBe("B/C");
    expect(shown()).toBe("A B(x C(z) y) x");
    expect(store.state.pages.get(p.id)?.folder).toBe("B/C/z");
    await delivered();
    await store.undo();
    await delivered();
    await start();
    expect(shown()).toBe("A B(x y) C(z) x");
    expect(db.page(p.id)?.folder).toBe("C/z");
    expect(store.moveWorkspace("B/x", null)).toBeNull();
    expect(store.moveWorkspace("B", "B/x")).toBeNull();
  });

  it("名前を変えても並び順は変わらず、削除を取り消すと元の位置に戻る", async () => {
    for (const ws of ["A", "B", "C/x", "C/y"]) store.addWorkspace(ws);
    store.moveWorkspace("C", null, { id: "A", after: false });
    store.moveWorkspace("C/y", "C", { id: "C/x", after: false });
    store.renameWorkspace("C", "Z");
    expect(shown()).toBe("Z(y x) A B");
    store.deleteWorkspace("Z");
    expect(shown()).toBe("A B x y");
    await store.undo();
    expect(shown()).toBe("Z(y x) A B");
    // 取り消した後に入れたページも、やり直しで一緒に一段上へ移る
    const p = store.createPage({ title: "後から", folder: "Z" });
    await store.redo();
    expect(shown()).toBe("A B x y");
    expect(store.state.pages.get(p.id)?.folder).toBeNull();
    await store.undo();
    expect(shown()).toBe("Z(y x) A B");
    expect(store.state.pages.get(p.id)?.folder).toBe("Z");
    await delivered();
    await start();
    expect(shown()).toBe("Z(y x) A B");
  });

  it("ほかの人が消したワークスペースの並び順を送っても、復活しない", () => {
    db.changeWorkspaces(["A", "B"], []);
    db.changeWorkspaces([], ["B"], [["A", 1]]);
    expect(db.changeWorkspaces([], [], [["B", 2], ["A", 1]])).toBe(false);
    expect(db.changes(0)).toMatchObject({ workspaces: ["A"], workspaceOrder: [["A", 1]] });
  });
});

describe("ノートブック", () => {
  const delivered = () => vi.waitFor(() => expect(store.hasUnsent()).toBe(false), { timeout: 4000, interval: 20 });
  const kept = () => store.workspaces().sort();

  it("ワークスペースをまとめて作り、開き直しても、ほかの端末にも残る。取り消せる", async () => {
    for (const ws of ["C", "D", "総務"]) store.addWorkspace(ws);
    store.moveWorkspace("D", null, { id: "C", after: false });
    const p = store.createPage({ title: "P", folder: "C" });
    expect(store.putInNotebook("A社", ["D", "C"])).toBe(2);
    expect(store.state.pages.get(p.id)?.folder).toBe("A社/C");
    expect(store.notebooks()).toEqual(["A社"]);
    expect(store.state.workspaceOrder.get("A社/D")).toBeLessThan(store.state.workspaceOrder.get("A社/C")!);
    await delivered();
    expect(db.changes(0).notebooks).toEqual(["A社"]);
    await start();
    expect(store.notebooks()).toEqual(["A社"]);

    store.putInNotebook("A社", ["総務"]);
    expect(kept()).toContain("A社/総務");
    await store.undo();
    expect(kept()).toEqual(["A社", "A社/C", "A社/D", "総務"].sort());
    expect(store.notebooks()).toEqual(["A社"]);
  });

  it("作ったのを取り消すと、元の場所と並びに戻る", async () => {
    for (const ws of ["C", "D"]) store.addWorkspace(ws);
    store.moveWorkspace("D", null, { id: "C", after: false });
    const order = [...store.state.workspaceOrder];
    store.putInNotebook("A社", ["D"]);
    await store.undo();
    expect(kept()).toEqual(["C", "D"].sort());
    expect([...store.state.workspaceOrder]).toEqual(order);
    expect(store.notebooks()).toEqual([]);
    await store.redo();
    expect(store.notebooks()).toEqual(["A社"]);
    expect(kept()).toContain("A社/D");
  });

  it("中に同じ名前がある物は入れない", () => {
    for (const ws of ["A社/設計", "設計"]) store.addWorkspace(ws);
    expect(store.putInNotebook("A社", ["設計"])).toBe(0);
    expect(kept()).toEqual(["A社", "A社/設計", "設計"].sort());
  });

  it("名前を変えると印も付いていき、削除すると中身は残って「すべて」に戻る。取り消せば元に戻る", async () => {
    store.addWorkspace("A社/設計");
    store.setNotebook("A社", true);
    store.showNotebook("A社");
    store.renameWorkspace("A社", "B社");
    expect(store.notebooks()).toEqual(["B社"]);
    expect(store.currentNotebook()).toBeNull(); // 付け替えるのは、名前を変えた画面
    store.showNotebook("B社");
    store.deleteWorkspace("B社");
    expect([store.notebooks(), store.currentNotebook(), kept()]).toEqual([[], null, ["設計"]]);
    await store.undo();
    expect([store.notebooks(), store.currentNotebook()]).toEqual([["B社"], "B社"]);
    await delivered();
    expect(db.changes(0).notebooks).toEqual(["B社"]);
    store.showNotebook(null);
  });

  it("別のワークスペースの中へ移すと、ノートブックではなくなる", () => {
    for (const ws of ["A", "B"]) store.addWorkspace(ws);
    store.setNotebook("A", true);
    store.moveWorkspace("A", "B");
    expect(store.notebooks()).toEqual([]);
  });
});
