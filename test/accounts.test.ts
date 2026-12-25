import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkPassword } from "../server/accounts/password.ts";
import { sessionOf } from "../server/accounts/session.ts";
import { createApp } from "../server/app.ts";
import { Db } from "../server/db.ts";

const dir = mkdtempSync(join(tmpdir(), "accounts-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const DAY = 86400_000;
const SATO = { email: "Sato@Example.com ", password: "correct horse", name: "佐藤" };

/** クッキーを覚えるブラウザの代わり */
function browser(app: ReturnType<typeof createApp>, origin = "http://notes") {
  const jar = new Map<string, string>();
  /** body が Uint8Array なら、そのままのバイト列で送る */
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(origin + path, { method, headers: { ...headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }, body: body instanceof Uint8Array ? new Uint8Array(body) : body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!;
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return res;
  };
  return { call, jar, cookie: () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
}
const setup = (db = new Db(":memory:")) => ({ db, app: createApp(db, { broadcast() {} }, dir, null) });

describe("ログインしていない人", () => {
  it("ノートの中身が分かる API と添付は、すべて断る", async () => {
    const { app } = setup();
    // 新しい API を足した時も漏れないよう、登録されている経路から作る
    const open = ["/api/health", "/ca.crt", "/api/accounts", "/api/session"];
    const routes = app.routes.filter((r) => r.method !== "ALL" && !open.includes(r.path));
    expect(routes.length).toBeGreaterThan(20);
    for (const r of routes) {
      const res = await app.request(r.path.replace(/:\w+/g, "01ABCDEFGHJKMNPQRSTVWXYZ00"), { method: r.method });
      expect([r.method, r.path, res.status]).toEqual([r.method, r.path, 401]);
    }
    expect((await app.request("/api/session", { method: "DELETE" })).status).toBe(401);
    expect((await app.request("/api/health")).status).toBe(200);
    expect((await app.request("/api/me", { headers: { cookie: "notes_session=x; broken" } })).status).toBe(401);
  });

  it("ログインが無かった頃の画面には、書いた分を手元に残させて、新しい版に気付かせる", async () => {
    const { app, db } = setup();
    db.save({ id: "01ABCDEFGHJKMNPQRSTVWXYZ00", title: "秘密", body: "", folder: null, pinned: false, createdAt: 1 }, null, "佐藤");
    const headers = { "x-user": "sato" };
    const res = await app.request("/api/pages?since=0", { headers });
    expect(await res.json()).toEqual({ pages: [], removed: [], seq: 0, epoch: db.epoch });
    expect((await app.request("/api/pages/01ABCDEFGHJKMNPQRSTVWXYZ00", { method: "PUT", headers, body: "{}" })).status).toBe(503);
  });
});

describe("登録とログイン", () => {
  it("登録するとログインした状態になり、書いた人の名前はサーバーが決める", async () => {
    const { app, db } = setup();
    const b = browser(app);
    const res = await b.call("POST", "/api/accounts", SATO);
    expect(res.status).toBe(201);
    expect(res.headers.getSetCookie()[0]).toMatch(/^notes_session=.*HttpOnly; SameSite=Lax$/);
    const me = await res.json();
    expect(me).toMatchObject({ email: "sato@example.com", name: "佐藤", department: "" });
    expect(JSON.stringify([me, await (await b.call("GET", "/api/members")).json()])).not.toContain("scrypt");
    const id = "01ABCDEFGHJKMNPQRSTVWXYZ00";
    await b.call("PUT", `/api/pages/${id}`, { title: "a", body: "b", baseEtag: null }, { "x-user": "suzuki" });
    expect(db.page(id)?.updatedBy).toBe("佐藤");
    // DB には、パスワードもクッキーの中身もそのままでは残らない
    const saved = JSON.stringify([db.sql.prepare("SELECT * FROM users").all(), db.sql.prepare("SELECT * FROM sessions").all()]);
    expect(saved).not.toContain(SATO.password);
    expect(saved).not.toContain(b.jar.get("notes_session"));
  });

  it("https では Secure を付け、http のクッキーと名前を分ける", async () => {
    const res = await browser(setup().app, "https://notes").call("POST", "/api/accounts", SATO);
    expect(res.headers.getSetCookie()[0]).toMatch(/^notes_session_s=.*Secure/);
  });

  it.each([
    [{ ...SATO, email: "sato" }, "メールアドレス"],
    [{ ...SATO, password: "short" }, "8文字以上"],
    [{ ...SATO, email: "other@example.com", name: " " }, "名前を入れて"],
    [{ ...SATO, email: "SATO@example.com" }, "登録済み"],
    [{ ...SATO, email: "other@example.com", name: "佐 藤" }, "すでに使っています"],
    [null, "メールアドレス"],
  ])("受け付けない登録 %#", async (body, reason) => {
    const { app } = setup();
    await browser(app).call("POST", "/api/accounts", SATO);
    const res = await browser(app).call("POST", "/api/accounts", body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain(reason);
  });

  it("同時に同じアドレスで登録しても、1人分だけできる", async () => {
    const { app, db } = setup();
    const all = await Promise.all([0, 1, 2].map((n) => browser(app).call("POST", "/api/accounts", { ...SATO, name: `佐藤${n}` })));
    expect(all.map((r) => r.status).sort()).toEqual([201, 400, 400]);
    expect(db.members()).toHaveLength(1);
  });

  it("違うパスワードでは入れず、ログアウトするとそのクッキーは使えなくなる", async () => {
    const { app } = setup();
    await browser(app).call("POST", "/api/accounts", SATO);
    const b = browser(app);
    const wrong = await b.call("POST", "/api/session", { email: SATO.email, password: "wrong wrong" });
    const nobody = await b.call("POST", "/api/session", { email: "no@example.com", password: "wrong wrong" });
    expect([wrong.status, nobody.status]).toEqual([400, 400]);
    expect(await wrong.json()).toEqual(await nobody.json()); // アドレスの有無が分からない
    expect((await b.call("POST", "/api/session", SATO)).status).toBe(200);
    const cookie = b.cookie();
    expect((await b.call("DELETE", "/api/session")).status).toBe(204);
    expect(b.jar.size).toBe(0);
    expect((await app.request("/api/me", { headers: { cookie } })).status).toBe(401);
  });

  it("続けて間違えると少しの間ログインできない。もうログインしている人は使える", async () => {
    const { app } = setup();
    const b = browser(app);
    await b.call("POST", "/api/accounts", SATO);
    const tries = await Promise.all(Array.from({ length: 12 }, () => browser(app).call("POST", "/api/session", { email: SATO.email, password: "wrong wrong" })));
    expect(tries.filter((r) => r.status === 429)).toHaveLength(2);
    expect((await browser(app).call("POST", "/api/session", SATO)).status).toBe(429);
    expect((await b.call("GET", "/api/me")).status).toBe(200);
  });

  it("使っていれば続き、90日使わなければ切れる", async () => {
    const { app, db } = setup();
    const b = browser(app);
    await b.call("POST", "/api/accounts", SATO);
    expect((await b.call("GET", "/api/me")).headers.getSetCookie()).toEqual([]);
    db.sql.prepare("UPDATE sessions SET seen_at = ?").run(Date.now() - 2 * DAY);
    expect((await b.call("GET", "/api/me")).headers.getSetCookie()).toHaveLength(1);
    expect(sessionOf(db, b.cookie())?.stale).toBe(false);
    expect(sessionOf(db, b.cookie(), Date.now() + 91 * DAY)).toBeNull();
  });
});

describe("プロファイル", () => {
  it("自分の分だけを書き換えられ、ほかの人の名前にはできない", async () => {
    const { app } = setup();
    const [a, b] = [browser(app), browser(app)];
    await a.call("POST", "/api/accounts", SATO);
    await b.call("POST", "/api/accounts", { ...SATO, email: "suzuki@example.com", name: "鈴木" });
    const res = await b.call("PUT", "/api/me", { name: "鈴木", department: " 開発部 ", rank: "A", title: 3, email: "x@example.com", id: "x" });
    expect(await res.json()).toMatchObject({ email: "suzuki@example.com", department: "開発部", rank: "A", title: "" });
    expect((await b.call("PUT", "/api/me", { name: "佐藤" })).status).toBe(400);
    const members = (await (await a.call("GET", "/api/members")).json()) as { name: string; rank: string }[];
    expect(members.map((m) => [m.name, m.rank])).toEqual([["佐藤", ""], ["鈴木", "A"]]);
    expect(await (await a.call("GET", "/api/names")).json()).toEqual(["佐藤", "鈴木"]); // まだ何も書いていない人も候補に出る
  });

  it("画像は本人が付け替え、ログインした全員に見える。変えると URL も変わる", async () => {
    const { app, db } = setup();
    const [a, b] = [browser(app), browser(app)];
    const { id } = (await (await a.call("POST", "/api/accounts", SATO)).json()) as { id: string };
    await b.call("POST", "/api/accounts", { ...SATO, email: "suzuki@example.com", name: "鈴木" });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const put = async (data: Buffer) => (await (await a.call("PUT", "/api/me/avatar", data)).json()) as { avatar: string; name: string };

    const first = await put(png);
    expect(first).toMatchObject({ name: "佐藤", avatar: expect.stringContaining(`/api/avatars/${id}?v=`) });
    const res = await b.call("GET", first.avatar);
    expect([res.headers.get("content-type"), res.headers.get("x-content-type-options"), res.headers.get("cache-control")]).toEqual(["image/png", "nosniff", expect.stringContaining("immutable")]);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(png);
    expect((await app.request(first.avatar)).status).toBe(401);

    const second = await put(Buffer.from([0xff, 0xd8, 0xff, 1]));
    expect(second.avatar).not.toBe(first.avatar);
    expect((await b.call("GET", first.avatar)).headers.get("cache-control")).toBe("private, no-cache");
    // プロファイルを書き換えても画像は残り、画像の URL は自分では書けない
    expect(await (await a.call("PUT", "/api/me", { name: "佐藤", avatar: "https://example.com/x.png" })).json()).toMatchObject({ avatar: second.avatar });
    expect(((await (await b.call("GET", "/api/members")).json()) as { avatar: string }[]).map((m) => m.avatar)).toEqual([second.avatar, ""]);

    expect(await (await a.call("DELETE", "/api/me/avatar")).json()).toMatchObject({ avatar: "" });
    expect((await b.call("GET", second.avatar)).status).toBe(404);
    await put(png);
    db.removeUser(id);
    expect(db.avatar(id)).toBeNull();
  });

  it.each([
    ["SVG", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>"), 400],
    ["空", Buffer.alloc(0), 400],
    ["大きすぎる画像", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300 * 1024)]), 413],
  ])("画像として受け付けない: %s", async (_, data, status) => {
    const { app, db } = setup();
    const b = browser(app);
    await b.call("POST", "/api/accounts", SATO);
    const res = await b.call("PUT", "/api/me/avatar", data, { "content-type": "image/png" });
    expect([res.status, typeof (await res.json()).error]).toEqual([status, "string"]);
    expect(db.members()[0]?.avatar).toBe("");
  });

  it("パスワードを変えると、ほかの端末だけログインし直しになる", async () => {
    const { app } = setup();
    const [here, there] = [browser(app), browser(app)];
    await here.call("POST", "/api/accounts", SATO);
    await there.call("POST", "/api/session", SATO);
    expect((await here.call("PUT", "/api/me/password", { current: "wrong wrong", next: "new password" })).status).toBe(400);
    expect((await here.call("PUT", "/api/me/password", { current: SATO.password, next: "short" })).status).toBe(400);
    expect((await here.call("PUT", "/api/me/password", { current: SATO.password, next: "new password" })).status).toBe(204);
    expect([(await here.call("GET", "/api/me")).status, (await there.call("GET", "/api/me")).status]).toEqual([200, 401]);
    expect((await there.call("POST", "/api/session", { ...SATO, password: "new password" })).status).toBe(200);
  });
});

it("管理者の道具で、仮のパスワードの発行とアカウントの削除ができる", async () => {
  const db = new Db(join(dir, "notes.db"));
  const { app } = setup(db);
  const b = browser(app);
  await b.call("POST", "/api/accounts", SATO);
  const cli = (...args: string[]) => execFileSync(process.execPath, ["server/accounts/cli.ts", ...args], { env: { ...process.env, DATA_DIR: dir }, encoding: "utf8", stdio: "pipe" });
  expect(cli("list")).toContain("sato@example.com\t佐藤");
  const password = /パスワード: (\S+)/.exec(cli("reset", "SATO@example.com"))![1];
  expect(await checkPassword(password, db.login("sato@example.com")!.password)).toBe(true);
  expect((await b.call("GET", "/api/me")).status).toBe(401);
  cli("remove", "sato@example.com");
  expect(db.members()).toEqual([]);
  expect(() => cli("reset", "sato@example.com")).toThrow();
  expect(() => cli()).toThrow();
  db.sql.close();
});
