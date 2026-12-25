import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

test("新しい版が配られると案内が出て、切り替えると消える", async ({ page }) => {
  await login(page);
  await expect(page.locator(".update-bar")).toHaveCount(0);
  // 途中で unroute すると返事の途中の分とぶつかるので、印で切り替える
  let newer = true;
  await page.route("**/api/pages?*", async (route) => {
    if (!newer) return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), "x-app-version": "newer" } });
  });
  await page.reload();
  await expect(page.locator(".update-bar")).toContainText("新しい版があります");
  newer = false;
  await page.locator(".update-bar").getByRole("button", { name: "切り替える" }).click();
  await expect(page.locator(".home")).toBeVisible();
  await expect(page.locator(".update-bar")).toHaveCount(0);
});

test("エディタを読み込めない時は、真っ白にせず本文をコピーできる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await createFromPalette(page, uniqueTitle("故障"));
  await editor(page).click();
  await page.keyboard.insertText("取り出したい本文");
  await waitSaved(page);
  await page.evaluate("navigator.serviceWorker.getRegistrations().then((rs) => Promise.all(rs.map((r) => r.unregister()))).then(() => caches.keys()).then((ks) => Promise.all(ks.map((k) => caches.delete(k))))");
  await context.route("**/assets/editor-*.js", (r) => r.abort());
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("うまく表示できませんでした");
  await page.getByRole("button", { name: "本文をコピー" }).click();
  await expect(page.getByRole("button", { name: "コピーしました" })).toBeVisible();
  expect(await page.evaluate("navigator.clipboard.readText()")).toContain("取り出したい本文");
  await page.getByRole("link", { name: "使い方" }).first().click();
  await expect(page.getByRole("heading", { name: "使い方" })).toBeVisible();
});

test("ゴミ箱から戻せない時は、理由を知らせる", async ({ page }) => {
  await login(page, "通信エラー");
  const title = uniqueTitle("戻せない");
  await createFromPalette(page, title);
  await waitSaved(page);
  await page.getByTitle("メニュー").click();
  await page.getByRole("button", { name: "ゴミ箱へ移動" }).click();
  await page.getByRole("link", { name: "ゴミ箱" }).first().click();
  await page.route("**/restore", (r) => r.abort());
  await page.locator(".row").filter({ hasText: title }).getByRole("button", { name: "元に戻す" }).click();
  await expect(page.locator(".toast")).toContainText("元に戻せませんでした。サーバーにつながりません");
});

test("入力欄の外で ? を押すと使い方が開き、設定でサーバーの状態が見える", async ({ page }) => {
  await login(page);
  await page.keyboard.press("?");
  await expect(page.getByRole("heading", { name: "ショートカット" })).toBeVisible();
  await expect(page).toHaveTitle("使い方 - ノート");
  await page.getByRole("link", { name: "設定" }).first().click();
  await expect(page.locator(".status")).toContainText("自動バックアップは止めてあります");
  await expect(page.locator(".status")).toContainText("空き");
});
