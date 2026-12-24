import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { Db } from "../server/db.ts";

const dir = mkdtempSync(join(tmpdir(), "notes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function setup() {
  const db = new Db(":memory:");
  const sent: unknown[] = [];
  const app = createApp(db, { broadcast: (m) => sent.push(m) }, dir, null);
  const put = (id: string, body: object, user = "佐藤") =>
    app.request(`/api/pages/${id}`, { method: "PUT", headers: { "content-type": "application/json", "x-user": encodeURIComponent(user) }, body: JSON.stringify(body) });
  return { db, app, sent, put };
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

describe("圧縮", () => {
  it("長い文字の応答だけを縮め、添付はそのまま送る", async () => {
    const { app, put } = setup();
    const get = (path: string, accept = "gzip, br") => app.request(path, { headers: { "accept-encoding": accept } });
    expect((await get("/api/pages?since=0")).headers.get("content-encoding")).toBeNull();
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

  it("履歴は編集者が替わった時に控える。ゴミ箱から戻せる", async () => {
    const { app, put, db } = setup();
    const e1 = (await (await put(ID, { title: "a", body: "1", baseEtag: null })).json()).etag;
    const e2 = (await (await put(ID, { title: "a", body: "2", baseEtag: e1 })).json()).etag; // 同じ人・10分以内 → 控えない
    await put(ID, { title: "a", body: "3", baseEtag: e2 }, "鈴木");
    const vs = await (await app.request(`/api/pages/${ID}/versions`)).json();
    expect(vs).toHaveLength(1);
    expect(await (await app.request(`/api/pages/${ID}/versions/${vs[0].id}`)).json()).toMatchObject({ body: "2" });

    const seq = db.seq;
    await app.request(`/api/pages/${ID}`, { method: "DELETE", headers: { "x-user": "x" } });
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
    expect(db.purge()).toBe(1);
    expect(db.changes(seen).removed).toEqual([ID]);
    expect(db.changes(0).removed).toEqual([]);
    // 書き残しが後から届いて作り直されたら、消えたとは伝えない
    await put(ID, { title: "a", body: "y", baseEtag: "1" });
    expect(db.changes(seen)).toMatchObject({ removed: [], pages: [{ body: "y" }] });
  });
});
