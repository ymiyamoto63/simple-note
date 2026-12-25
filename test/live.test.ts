import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { jsonFields } from "../server/http/json.ts";
import { liveHub } from "../server/live.ts";

describe("届いた JSON の読み方", () => {
  it("項目の集まりでなければ空にする", () => {
    expect(jsonFields('{"a":1}')).toEqual({ a: 1 });
    for (const raw of ["null", "1", '"a"', "[1]", "{", ""]) expect(jsonFields(raw)).toEqual({});
  });
});

describe("WebSocket の合図", () => {
  let server: Server;
  afterEach(() => new Promise((r) => server.close(r)));

  it("null や壊れた合図が届いても、サーバーは落ちずに答え続ける", async () => {
    server = createServer();
    server.on("upgrade", liveHub(() => [], (cookie) => (cookie ? cookie : null)).onUpgrade);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws?client=a`, { headers: { cookie: "a" }, origin: `http://127.0.0.1:${port}` });
    await new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject));
    for (const raw of ["null", "{", "[]"]) ws.send(raw);
    const answer = new Promise((r) => ws.once("message", (m) => r(String(m))));
    ws.send("ping");
    expect(await answer).toBe("pong");
    const other = new WebSocket(`ws://127.0.0.1:${port}/api/ws?client=b`, { headers: { cookie: "b" }, origin: `http://127.0.0.1:${port}` });
    await new Promise((resolve, reject) => other.once("open", resolve).once("error", reject));
    const ping = new Promise((r) => ws.once("message", (m) => r(JSON.parse(String(m)))));
    other.send(JSON.stringify({ type: "presence", pageId: "p", editing: true }));
    expect(await ping).toMatchObject({ type: "presence-ping", pageId: "p", name: "b", email: "b" }); // email は以前の画面が読む
    other.terminate();
    ws.terminate();
  });
});
