import { describe, expect, it } from "vitest";
import { Db } from "../server/db.ts";
import { addressesOf, dueList, dueMessage, dueNotifier, publicOrigin } from "../server/m365/due.ts";
import { settingsText } from "../server/ops/settings.ts";
import { serverStatus } from "../server/ops/status.ts";
import type { Page } from "../shared/types.ts";

const page = (id: string, body: string, title = id, folder: string | null = null): Page => ({ id, title, body, folder, pinned: false, etag: "1", updatedBy: "鈴木", createdAt: 0, updatedAt: 0 });
const texts = (items: { text: string }[]) => items.map((i) => i.text);
const FRI = new Date(2026, 11, 25, 9, 5);
const MON = new Date(2026, 11, 28, 9, 5);
const quiet = { info() {}, warn() {} } as unknown as Console;

function setup(replies: (Response | Error)[]) {
  const db = new Db(":memory:");
  const sent: { url: string; text: string }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    sent.push({ url, text: String(init.body) });
    const r = replies.shift() ?? new Response(null, { status: 202 });
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  const add = (id: string, title: string, body: string) => db.save({ id, title, body, folder: null, pinned: false, createdAt: 0 }, null, "鈴木");
  return { db, sent, add, n: dueNotifier(db, { webhook: "https://hook.example/secret", hour: 9, origin: "https://notes.example:8443" }, fetchImpl, quiet) };
}

describe("やることの期限を Teams に知らせる", () => {
  it("今日・次の営業日まで・過ぎた物に分ける。済み・期限なし・先の物・テンプレートは載せない", () => {
    const body = ["- [ ] 今日 〆12/25", "- [ ] 土曜 〆12/26", "- [ ] 月曜 〆12/28", "- [ ] 先 〆2027/1/4", "- [ ] 昨日 〆12/24", "- [ ] 前から 〆12/22", "- [x] 済み 〆12/25", "- [ ] 期限なし"].join("\n");
    const l = dueList([page("A", body), page("T", "- [ ] 型 〆12/25", "型", "テンプレート")], [], FRI);
    expect([texts(l.today), texts(l.next), texts(l.over)]).toEqual([["今日"], ["土曜", "月曜"], ["昨日"]]);
  });

  it("過ぎた物は、週の最初の営業日には全部載せる", () => {
    expect(texts(dueList([page("A", "- [ ] 前から 〆12/22\n- [ ] 土曜 〆12/26")], [], MON).over)).toEqual(["前から", "土曜"]);
    // 月曜が祝日（成人の日）なら火曜
    expect(texts(dueList([page("A", "- [ ] 前から 〆2027/1/5")], [], new Date(2027, 0, 12, 9))!.over)).toEqual(["前から"]);
    expect(dueList([page("A", "- [ ] 前から 〆2027/1/5")], [], new Date(2027, 0, 13, 9)).over).toEqual([]);
  });

  it("実行した手順書は、写しの方だけを載せる", () => {
    const run = page("R", "---\ntype: 作業記録\nresource: /p/M\n---\n- [ ] 配る 〆12/25", "実行");
    expect(dueList([page("M", "- [ ] 配る 〆12/25"), run], [], FRI).today.map((i) => i.page.id)).toEqual(["R"]);
  });

  it("宛先の表の人をメンションし、無い人は名前だけにする", () => {
    const to = page("Z", "| 名前 | メール |\n| --- | --- |\n| 佐藤 太郎 | [sato@contoso.com](mailto:sato@contoso.com) |", "Teamsの宛先");
    const addresses = addressesOf([to]);
    expect(addresses).toEqual([{ name: "佐藤 太郎", mail: "sato@contoso.com" }]);
    const people = ["鈴木", "佐藤 太郎"];
    const l = dueList([page("A", "- [ ] a_b*c* @佐藤 〆12/25\n- [ ] 送る（鈴木）〆12/25\n- [ ] だれか 〆12/25")], people, FRI);
    const text = dueMessage(l, addresses, people, "https://n:8443", FRI);
    const { content } = JSON.parse(text).attachments[0];
    expect(content.msteams.entities).toEqual([{ type: "mention", text: "<at>佐藤 太郎</at>", mentioned: { id: "sato@contoso.com", name: "佐藤 太郎" } }]);
    expect(content.body.filter((b: { type: string; spacing?: string }) => b.spacing === "None").map((b: { text: string }) => b.text)).toEqual(["<at>佐藤 太郎</at>", "鈴木", "担当なし"]);
    expect(text).toContain("https://n:8443/p/A");
  });

  it("多すぎる時は、Teams の上限に収まるまで減らして残りの件数を出す", () => {
    const l = dueList([page("A", Array.from({ length: 200 }, (_, i) => `- [ ] ${"長い".repeat(80)}${i} @人${i} 〆12/25`).join("\n"), "題".repeat(200))], [], FRI);
    const text = dueMessage(l, [], [], "https://n:8443", FRI);
    expect(Buffer.byteLength(text)).toBeLessThan(28_000);
    expect(text).toMatch(/ほか 1\d\d 件/);
  });

  it("営業日の決めた時刻から、1日1回だけ送る", async () => {
    const { n, add, sent } = setup([]);
    add("A", "定例", "- [ ] 送る 〆12/25");
    expect(n.due(new Date(2026, 11, 25, 8, 59))).toBe(false);
    expect(n.due(new Date(2026, 11, 26, 9))).toBe(false);
    expect(n.due(new Date(2026, 11, 25, 18))).toBe(false);
    expect(n.due(FRI)).toBe(true);
    expect(await n.run(FRI)).toBe(true);
    expect(n.due(FRI)).toBe(false);
    expect(n.due(MON)).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("該当が無ければ送らない。初めての時だけ、つながったことを知らせる", async () => {
    const { n, sent } = setup([]);
    expect(await n.run(FRI)).toBe(true);
    expect(sent[0]!.text).toContain("つながりました");
    expect(await n.run(MON)).toBe(false);
    expect(n.due(MON)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("失敗したらやり直し、管理者に知らせる。返事が無いだけの時は二重に送らない", async () => {
    const { n, db } = setup([new Response(null, { status: 400 }), new DOMException("x", "TimeoutError")]);
    const warnings = () => serverStatus(db, { dataDir: "/", backupDir: null, keepDays: 0, startedAt: 0, teamsDue: true }).warnings.join();
    await expect(n.run(FRI)).rejects.toThrow("400");
    expect(n.due(FRI)).toBe(true);
    expect(warnings()).toContain("Teams へ期限を知らせられませんでした");
    await expect(n.run(FRI)).rejects.toThrow("返事");
    expect(n.due(FRI)).toBe(false);
    await n.run(MON);
    expect(warnings()).not.toContain("期限");
  });

  it("開く URL を設定から作り、受信 URL は控えに書かない", () => {
    expect(publicOrigin({ TLS_HOSTS: "notes.local,10.0.0.1", PUBLIC_HTTPS_PORT: "443" })).toBe("https://notes.local");
    expect(publicOrigin({ PUBLIC_URL: "https://a.example/x" })).toBe("https://a.example");
    expect(publicOrigin({})).toBeNull();
    expect(settingsText({ TEAMS_WEBHOOK_URL: "https://hook.example/secret" })).not.toContain("hook.example");
  });
});
