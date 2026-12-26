import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { Db } from "../server/db.ts";
import { signedIn } from "./signIn.ts";
import { allowedHost } from "../server/http/hosts.ts";

const dir = mkdtempSync(join(tmpdir(), "notes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function setup() {
  const db = new Db(":memory:");
  const sent: unknown[] = [];
  const server = createApp(db, { broadcast: (m) => sent.push(m) }, dir, null);
  const put = (id: string, body: object, user = "佐藤") =>
    signedIn(server, db, user).request(`/api/pages/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { db, app: signedIn(server, db), sent, put };
}
const upload = async (app: ReturnType<typeof setup>["app"], name: string, data = name) =>
  ((await (await app.request("/api/files", { method: "POST", headers: { "x-filename": encodeURIComponent(name) }, body: data })).json()) as { url: string }).url;

describe("添付を保存する時の名前", () => {
  it("リンクの表示名を使い、拡張子は添付のものにする", async () => {
    const { app } = setup();
    const url = await upload(app, "見積書.xlsx");
    const name = async (q: string) => decodeURIComponent((await app.request(url + q)).headers.get("content-disposition") ?? "");
    expect(await name(`?name=${encodeURIComponent("見積書.xlsx")}`)).toBe("attachment; filename*=UTF-8''見積書.xlsx");
    expect(await name(`?name=${encodeURIComponent("12月の見積")}`)).toBe("attachment; filename*=UTF-8''12月の見積.xlsx");
    expect(await name(`?name=${encodeURIComponent("a/b\r\n\"x.exe")}`)).toBe("attachment; filename*=UTF-8''a_b___x.exe.xlsx");
    expect(await name("")).toBe("attachment");
  });
});

describe("開く名前と、よそのサイトからの通信", () => {
  const names = ["notes.example.co.jp", "*.corp.example.com"];
  it.each([
    ["192.168.1.10:8080", true],
    ["[fe80::1]:8443", true],
    ["localhost:8080", true],
    ["notes-server:8080", true],
    ["notes.example.local", true],
    ["NOTES.example.co.jp:8443", true],
    ["a.corp.example.com", true],
    ["a.b.corp.example.com", false],
    ["corp.example.com", false],
    ["evil.example", false],
    ["notes.example.co.jp.evil.example", false],
    ["", false],
  ])("%s → %s", (host, ok) => expect(allowedHost(host, names)).toBe(ok));

  it("知らない名前では中身を返さず、よそのサイトからの書き込みを断る", async () => {
    const { app } = setup();
    const res = await app.request("/api/pages?since=0", { headers: { host: "evil.example" } });
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("TLS_HOSTS に evil.example");
    const post = (origin: string) => app.request("/api/files", { method: "POST", headers: { host: "notes:8080", origin }, body: "x" });
    expect((await post("https://evil.example")).status).toBe(403);
    expect((await post("null")).status).toBe(403);
    expect((await post("http://notes:8080")).status).toBe(200);
  });
});

describe("添付を完全に消す", () => {
  it("ゴミ箱のページを消すと、そのページだけで使っていた添付も消える", async () => {
    const { app, put } = setup();
    const only = await upload(app, "only.xlsx");
    const old = await upload(app, "old.xlsx");
    const shared = await upload(app, "shared.xlsx");
    const e = (await (await put(ID, { title: "a", body: `[見積](${only}) [前](${old}) [共通](${shared})`, baseEtag: null })).json()).etag;
    await put(ID, { title: "a", body: `[見積](${only}) [共通](${shared})`, baseEtag: e }, "鈴木");
    await put("01JTESTPAGE000000000000001", { title: "b", body: `[共通](${shared})`, baseEtag: null });
    expect(await (await app.request(`/api/pages/${ID}/files`)).json()).toMatchObject([
      { label: "見積", current: true, others: 0 },
      { label: "共通", current: true, others: 1 },
      { label: "前", current: false, others: 0 },
    ]);
    const purge = () => app.request(`/api/trash/${ID}`, { method: "DELETE" });
    expect((await purge()).status).toBe(404); // ゴミ箱に無い
    await app.request(`/api/pages/${ID}`, { method: "DELETE" });
    expect((await purge()).status).toBe(204);
    expect(await Promise.all([only, old, shared].map(async (u) => (await app.request(u)).status))).toEqual([404, 404, 200]);
  });

  it("添付だけを消し、同じ物を貼り直せる", async () => {
    const { app, db } = setup();
    const url = await upload(app, "secret.xlsx");
    const name = url.slice(3);
    const remove = (n: string) => app.request(`/api/files/${n}`, { method: "DELETE" });
    expect((await remove("..%2Fnotes.db")).status).toBe(404);
    expect((await remove(name)).status).toBe(204);
    expect((await app.request(url)).status).toBe(404);
    expect(db.removedFiles()).toEqual([name]);
    expect(await upload(app, "secret.xlsx")).toBe(url);
    expect((await app.request(url)).status).toBe(200);
    expect(db.removedFiles()).toEqual([]);
  });
});

describe("圧縮", () => {
  it("長い文字の応答だけを縮め、添付はそのまま送る", async () => {
    const { app, put } = setup();
    const get = (path: string, accept = "gzip, br") => app.request(path, { headers: { "accept-encoding": accept } });
    expect((await get("/api/me")).headers.get("content-encoding")).toBeNull();
    await put(ID, { title: "a", body: "あいう".repeat(2000), baseEtag: null });
    const res = await get("/api/pages?since=0");
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const { gunzipSync } = await import("node:zlib");
    expect(JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString()).pages[0].body).toHaveLength(6000);
    expect((await get("/api/pages?since=0", "gzip;q=0")).headers.get("content-encoding")).toBeNull();
    expect((await get(await upload(app, "a.csv", "x,".repeat(5000)))).headers.get("content-encoding")).toBeNull();
  });
});
const ID = "01JTESTPAGE000000000000000";

describe("社内サーバー API", () => {
  it("開いたままの以前の画面が読む itemId を付けて返す", async () => {
    const { app, put } = setup();
    expect(await (await put(ID, { title: "a", body: "x", baseEtag: null })).json()).toMatchObject({ itemId: ID });
    expect((await (await put(ID, { title: "a", body: "y", baseEtag: null })).json()).current).toMatchObject({ itemId: ID });
    expect((await (await app.request("/api/pages?since=0")).json()).pages).toMatchObject([{ itemId: ID }]);
    await app.request(`/api/pages/${ID}`, { method: "DELETE" });
    expect(await (await app.request("/api/trash")).json()).toMatchObject([{ id: ID, itemId: ID }]);
    expect(await (await app.request(`/api/trash/${ID}/restore`, { method: "POST" })).json()).toMatchObject({ itemId: ID });
  });

  it("新規 → 更新 → 古い版からの保存は 409 で今の中身を返す", async () => {
    const { app, put, sent } = setup();
    const r1 = await put(ID, { title: "a", body: "x", baseEtag: null });
    expect(r1.status).toBe(200);
    const e1 = (await r1.json()).etag;
    const r2 = await put(ID, { title: "a", body: "y", baseEtag: e1 }, "鈴木");
    expect(r2.status).toBe(200);
    const r3 = await put(ID, { title: "a", body: "z", baseEtag: e1 });
    expect(r3.status).toBe(409);
    expect((await r3.json()).current).toMatchObject({ body: "y", updatedBy: "鈴木" });
    expect(sent).toHaveLength(2);
    const all = await (await app.request("/api/pages?since=0")).json();
    expect(all.pages).toHaveLength(1);
    const none = await (await app.request(`/api/pages?since=${all.seq}`)).json();
    expect(none.pages).toHaveLength(0);
  });

  it("過ぎた時刻の本文を取り出せる。置き場所の移動や、使われなかった版には左右されない", async () => {
    const { app, db } = setup();
    const day = (n: number) => 1_700_000_000_000 + n * 86400_000;
    let etag: string | null = null;
    const save = (body: string, at: number, folder: string | null = null) => {
      const r = db.save({ id: ID, title: "a", body, folder, pinned: false, createdAt: day(1) }, etag, "佐藤", at);
      if (r.ok) etag = r.page.etag;
    };
    save("1日目", day(1));
    save("3日目", day(3));
    save("3日目", day(6), "開発"); // 移しただけ
    db.addVersion(ID, "a", "使われなかった版", "鈴木", day(4));
    const at = async (n: number) => (await (await app.request(`/api/pages/${ID}/at/${day(n)}`)).json()).body;
    expect([await at(0), await at(2), await at(3), await at(5), await at(7)]).toEqual([null, "1日目", "3日目", "3日目", "3日目"]);
    save("8日目", day(8), "開発");
    expect([await at(2), await at(5), await at(7), await at(8)]).toEqual(["1日目", "3日目", "3日目", "8日目"]);
    expect((await app.request(`/api/pages/${ID}/at/x`)).status).toBe(400);
  });

  it("前からある DB でも、過ぎた時刻の本文を取り出せる", () => {
    const file = join(dir, "old.db");
    const old = new Db(file);
    old.save({ id: ID, title: "a", body: "前", folder: null, pinned: false, createdAt: 1000 }, null, "佐藤", 1000);
    old.save({ id: ID, title: "a", body: "後", folder: null, pinned: false, createdAt: 1000 }, "1", "鈴木", 5000);
    old.sql.exec("ALTER TABLE pages DROP COLUMN text_at; ALTER TABLE versions DROP COLUMN text_at; ALTER TABLE versions DROP COLUMN unused");
    old.sql.close();
    const db = new Db(file);
    expect([db.bodyAt(ID, 500), db.bodyAt(ID, 3000), db.bodyAt(ID, 6000)]).toEqual([null, "前", "後"]);
    db.sql.close();
  });

  it("履歴は編集者が替わった時に控える。ゴミ箱から戻せる", async () => {
    const { app, put, db } = setup();
    const e1 = (await (await put(ID, { title: "a", body: "1", baseEtag: null })).json()).etag;
    const e2 = (await (await put(ID, { title: "a", body: "2", baseEtag: e1 })).json()).etag; // 同じ人・10分以内 → 控えない
    await put(ID, { title: "a", body: "3", baseEtag: e2 }, "鈴木");
    const vs = await (await app.request(`/api/pages/${ID}/versions`)).json();
    expect(vs).toHaveLength(1);
    expect(await (await app.request(`/api/pages/${ID}/versions/${vs[0].id}`)).json()).toMatchObject({ body: "2" });

    const seq = db.seq;
    await app.request(`/api/pages/${ID}`, { method: "DELETE" });
    expect((await (await app.request(`/api/pages?since=${seq}`)).json()).removed).toEqual([ID]);
    expect(await (await app.request("/api/trash")).json()).toHaveLength(1);
    expect((await app.request(`/api/trash/${ID}/restore`, { method: "POST" })).status).toBe(200);
    expect(db.page(ID)?.body).toBe("3");
  });

  it("PDF は ?view=1 の時だけ画面の中で開ける。ほかの形式は ?view=1 でもダウンロード扱い", async () => {
    const { app } = setup();
    const up = async (name: string) => (await (await app.request("/api/files", { method: "POST", headers: { "x-filename": name }, body: `中身 ${name}` })).json()).url as string;
    const pdf = await up("a.pdf");
    expect((await app.request(pdf)).headers.get("content-disposition")).toBe("attachment");
    const view = await app.request(`${pdf}?view=1`);
    expect(view.headers.get("content-type")).toBe("application/pdf");
    expect(view.headers.get("content-disposition")).toBe("inline");
    expect(view.headers.get("content-security-policy")).toBeNull();
    for (const name of ["b.html", "c.svg"]) {
      const res = await app.request(`${await up(name)}?view=1`);
      expect(res.headers.get("content-disposition")).toBe("attachment");
      expect(res.headers.get("content-security-policy")).toBe("sandbox");
    }
  });

  it("添付は sha256 名で保存し、画像以外はダウンロード扱い", async () => {
    const { app } = setup();
    const up = await app.request("/api/files", { method: "POST", headers: { "x-filename": "a.html" }, body: "<script>alert(1)</script>" });
    const { url } = await up.json();
    expect(url).toMatch(/^\/f\/[0-9a-f]{32}\.html$/);
    const got = await app.request(url);
    expect(got.headers.get("content-disposition")).toBe("attachment");
    expect((await app.request("/f/../../etc/passwd")).status).toBe(404);
  });

  it("ファイル名が長くても、添付の拡張子を残す", async () => {
    const { app } = setup();
    const up = (name: string) => app.request("/api/files", { method: "POST", headers: { "x-filename": encodeURIComponent(name) }, body: name });
    expect((await (await up(`${"長い名前".repeat(15)}.png`)).json()).url).toMatch(/^\/f\/[0-9a-f]{32}\.png$/);
  });

  it("完全に消したページも、長く開いていなかった端末に伝える", async () => {
    const { db, put } = setup();
    await put(ID, { title: "a", body: "x", baseEtag: null });
    const seen = db.seq;
    db.trash(ID, "佐藤", 0);
    expect(db.purge()).toEqual({ pages: 1, files: [] });
    expect(db.changes(seen).removed).toEqual([ID]);
    expect(db.changes(0).removed).toEqual([]);
    // 書き残しが後から届いて作り直されたら、消えたとは伝えない
    await put(ID, { title: "a", body: "y", baseEtag: "1" });
    expect(db.changes(seen)).toMatchObject({ removed: [], pages: [{ body: "y" }] });
  });
});
