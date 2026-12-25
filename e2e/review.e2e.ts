import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { type ChildProcess, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, signIn, uniqueTitle, waitSaved } from "./helpers.ts";

test("Excel などの添付は、リンクの名前で保存される", async ({ page, context }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("添付"));
  const { url } = await (await page.request.post("/api/files", { headers: { "x-filename": "a.xlsx" }, data: Buffer.from("PK") })).json();
  await editor(page).click();
  await page.keyboard.insertText(`\n[見積書.xlsx](${url})\n`);
  await waitSaved(page);
  const name = new Promise<string>((ok) => {
    page.on("download", (d) => ok(d.suggestedFilename()));
    context.on("page", (p) => p.on("download", (d) => ok(d.suggestedFilename())));
  });
  await page.locator(".cm-link", { hasText: "見積書" }).click();
  expect(await name).toBe("見積書.xlsx");
});

test("タブを2つ開いて別々に作ったページの、どちらの更新も知らせる", async ({ page: a, context, request }) => {
  await login(a, uniqueTitle("二つのタブ"));
  const b = await context.newPage();
  await b.goto("/");
  await expect(b.locator(".home")).toBeVisible();
  const made: string[] = [];
  for (const tab of [a, b]) {
    const title = uniqueTitle("タブ");
    await createFromPalette(tab, title);
    await waitSaved(tab);
    made.push(title);
  }
  await b.close();
  await a.goto("/");
  await expect(a.locator(".home")).toBeVisible();
  await signIn(request, "田中");
  const { pages } = await (await request.get("/api/pages?since=0")).json();
  for (const title of made) {
    const p = pages.find((x: { title: string }) => x.title === title);
    await request.put(`/api/pages/${p.id}`, { data: { ...p, body: `${p.body}\n追記`, baseEtag: p.etag } });
  }
  await a.getByRole("button", { name: /お知らせ/ }).click();
  for (const title of made) await expect(a.locator(".notice-item", { hasText: title })).toBeVisible();
});

test("更新の後に一度開いただけの端末でも、つながらない時に真っ白にならない", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "light-notes-sw-"));
  const dist = join(dir, "dist");
  cpSync(join(import.meta.dirname, "..", "dist"), dist, { recursive: true });
  const port = 8791;
  const url = `http://127.0.0.1:${port}`;
  let server: ChildProcess | undefined;
  const start = async () => {
    const env = { ...process.env, HTTPS: "0", PORT: String(port), DATA_DIR: join(dir, "data"), BACKUP_KEEP_DAYS: "0", STATIC_DIR: dist };
    server = spawn(process.execPath, [join(import.meta.dirname, "..", "server", "main.ts")], { env, stdio: "ignore" });
    await expect.poll(() => fetch(`${url}/api/health`).then((r) => r.ok, () => false)).toBe(true);
  };
  const stop = async () => {
    const gone = new Promise((ok) => server!.once("exit", ok));
    server!.kill();
    await gone;
  };
  try {
    await start();
    await page.goto(url);
    await page.getByRole("button", { name: "はじめての方は" }).click();
    await page.getByLabel("お名前").fill("テスト");
    await page.getByLabel("メールアドレス").fill("test@example.com");
    await page.getByLabel("パスワード").fill("e2e password");
    await page.getByRole("button", { name: "アカウントを作って始める" }).click();
    await page.getByRole("button", { name: "最初のページを作る" }).click();
    await page.locator(".title-input").fill("つながらなくても読める");
    await waitSaved(page);
    await page.reload(); // Service Worker が画面を控える
    await expect(page.locator(".title-input")).toHaveValue("つながらなくても読める");
    await stop();

    // 新しい版: 部品のファイル名がすべて変わる
    const assets = join(dist, "assets");
    const names = readdirSync(assets).filter((f) => /^(index|editor)-.*\.(js|css)$/.test(f));
    const renamed = (f: string) => f.replace(/^(\w+)-/, "$1-new");
    for (const f of names) renameSync(join(assets, f), join(assets, renamed(f)));
    for (const f of [join(dist, "index.html"), ...readdirSync(assets).filter((f) => /\.(js|css)$/.test(f)).map((f) => join(assets, f))]) {
      let text = readFileSync(f, "utf8");
      for (const n of names) text = text.replaceAll(n, renamed(n));
      writeFileSync(f, text.replace(/(app-version" content=")/, "$1new"));
    }
    await start();
    await page.goto(url);
    await expect(page.getByText("新しい版があります")).toBeVisible();
    await expect.poll(() => page.evaluate("caches.match('/').then((r) => r.text()).then((t) => t.includes('content=\"new'))")).toBe(true);
    await stop();

    await page.goto(url);
    await page.locator(".row", { hasText: "つながらなくても読める" }).click();
    await expect(editor(page)).toBeVisible();
  } finally {
    server?.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("間違えて貼った添付を、本文とサーバーから完全に消せる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("機密"));
  const { url } = await (await page.request.post("/api/files", { headers: { "x-filename": "s.xlsx" }, data: Buffer.from(uniqueTitle("中身")) })).json();
  await editor(page).click();
  await page.keyboard.insertText(`\n[社外秘.xlsx](${url})\n`);
  await waitSaved(page);
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "添付ファイル" }).click();
  const list = page.getByRole("dialog", { name: "添付ファイル" });
  await expect(list.locator(".row")).toContainText("社外秘.xlsx");
  await list.getByRole("button", { name: "完全に消す" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "完全に消す" }).click();
  await expect(list.getByText("このページに添付はありません。")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toContainText("社外秘.xlsx（削除した添付）");
  expect((await page.request.get(url)).status()).toBe(404);
});

test("ゴミ箱のページを今すぐ完全に消せる", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("消すページ");
  await createFromPalette(page, title);
  await waitSaved(page);
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "ゴミ箱へ移動" }).click();
  await expect(page.locator(".home")).toBeVisible();
  await waitSaved(page);
  await page.goto("/trash");
  const row = page.locator(".row", { hasText: title });
  await row.getByRole("button", { name: "完全に消す" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "完全に消す" }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "ゴミ箱" })).toBeVisible();
  await expect(row).toHaveCount(0);
});
