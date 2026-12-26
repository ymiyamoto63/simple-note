import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

test("名前を入れるとホームが開き、名前が表示される", async ({ page }) => {
  await login(page, "宮本");
  await expect(page.locator(".home-foot")).toContainText("宮本");
});

test("パレットからページを作って本文を書くと、サーバーに保存される", async ({ page, browser }) => {
  await login(page);
  const title = uniqueTitle("作成");
  await createFromPalette(page, title);

  await editor(page).click();
  await page.keyboard.type("保存の確認用の本文");
  await expect(editor(page)).toContainText("保存の確認用の本文");
  await waitSaved(page);

  // 手元（IndexedDB）を持たない別のブラウザから開いて、サーバーに届いたことを確かめる
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await login(p2, "別の人");
  await p2.getByRole("button", { name: /ページを開く・作る/ }).click();
  await p2.locator(".palette-input").fill(title);
  await p2.locator(".palette-item.kind-page").filter({ hasText: title }).first().click();
  await expect(p2.locator(".title-input")).toHaveValue(title);
  await expect(editor(p2)).toContainText("保存の確認用の本文");
  await other.close();
});

test("ほかの人の編集が開いている画面にすぐ届く", async ({ page, browser }) => {
  await login(page, "書く人");
  const title = uniqueTitle("同期");
  await createFromPalette(page, title);
  await waitSaved(page);
  const url = page.url();

  const other = await browser.newContext();
  const p2 = await other.newPage();
  await login(p2, "読む人");
  await p2.goto(url);
  await expect(p2.locator(".title-input")).toHaveValue(title);

  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("届いた？");
  await waitSaved(page);

  await expect(editor(p2)).toContainText("届いた？");
  await other.close();
});

test("リロードしても本文が残る", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("再読込");
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("# 見出し");
  await waitSaved(page);

  await page.reload();
  await expect(page.locator(".title-input")).toHaveValue(title);
  await expect(editor(page)).toContainText("見出し");
});

test("目次は横幅に余裕があれば右ペインに表示され、狭ければボタンで開く", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);
  await createFromPalette(page, uniqueTitle("目次"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("# はじめに");

  const toc = page.getByRole("navigation", { name: "目次", includeHidden: true });
  const toggle = page.getByRole("button", { name: "目次", exact: true });
  await expect(toc).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("## 詳細");

  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(toc).toBeVisible();
  await expect(toggle).toBeHidden();
  await expect(toc.getByRole("link")).toHaveText(["はじめに", "詳細"]);
  const tocBox = (await toc.boundingBox())!;
  const editorBox = (await editor(page).boundingBox())!;
  expect(tocBox.x).toBeGreaterThanOrEqual(editorBox.x + editorBox.width);
  expect(tocBox.x + tocBox.width).toBeLessThanOrEqual(1280);

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(toc).toBeHidden();
  await toggle.click();
  await expect(toc).toBeVisible();
  await toc.getByRole("link", { name: "詳細" }).click();
  await expect(page).toHaveURL((url) => decodeURIComponent(url.hash) === "#詳細");
  await expect(toc).toBeHidden();
});

test("ダークモードに切り替えると、図や検索パネルも暗くなり、リロードしても残る", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("配色"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("\n```mermaid\nflowchart LR\n  A[開始] --> B[終了]\n```\n\n本文");
  const body = page.locator("body");
  const node = page.locator(".cm-mermaid svg .node rect").first();
  const white = "rgb(255, 255, 255)";
  const dark = "rgb(25, 26, 29)";
  const lightNode = "rgb(255, 244, 227)"; // 明るい配色の --accent-soft
  await expect(node).toHaveCSS("fill", lightNode);
  await expect(body).toHaveCSS("background-color", white);
  await page.keyboard.press("Control+f");
  const panel = page.locator(".cm-panels");
  const lightPanel = "rgb(245, 245, 245)"; // CodeMirror 標準の明るいパネルの色
  await expect(panel).toHaveCSS("background-color", lightPanel);

  await page.getByRole("button", { name: "ダークモードにする" }).click();
  await expect(body).toHaveCSS("background-color", dark);
  await expect(node).not.toHaveCSS("fill", lightNode);
  await expect(panel).not.toHaveCSS("background-color", lightPanel);
  await waitSaved(page);

  await page.reload();
  await expect(body).toHaveCSS("background-color", dark);
  await expect(node).not.toHaveCSS("fill", lightNode);

  await page.getByRole("button", { name: "ライトモードにする" }).click();
  await expect(body).toHaveCSS("background-color", white);
  await expect(node).toHaveCSS("fill", lightNode);
});
