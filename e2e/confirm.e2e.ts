import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

const sideLink = (page: Page, title: string) => page.locator(".sidebar").getByRole("link", { name: title, exact: true });

test("ページの削除は専用の確認で尋ね、やめれば何も変わらない", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("確認");
  await createFromPalette(page, title);
  await waitSaved(page);
  const link = sideLink(page, title);
  const ask = page.getByRole("alertdialog", { name: `「${title}」を削除しますか？` });

  await link.focus();
  await page.keyboard.press("Delete");
  await expect(ask).toContainText("ゴミ箱へ移動します");
  await expect(ask.getByRole("button", { name: "削除" })).toBeFocused();
  // 文字を押した後でも、下の画面のショートカットは働かず、Esc で閉じて元の場所に戻る
  await ask.getByText("ゴミ箱へ移動します").click();
  const url = page.url();
  await page.keyboard.press("c");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "ページを開く" })).toHaveCount(0);
  expect(page.url()).toBe(url);
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(link).toBeFocused();

  // 外側を押しても、「戻る」でも閉じる
  await page.keyboard.press("Delete");
  await expect(ask).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(ask).toHaveCount(0);
  await link.focus();
  await page.keyboard.press("Delete");
  await expect(ask).toBeVisible();
  await page.goBack();
  await expect(ask).toHaveCount(0);
  await expect(link).toBeVisible();

  // Delete、Enter だけで消せて、元に戻せる
  await link.focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await expect(link).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(link).toBeVisible();
});

test("元に戻せない削除は、キャンセルが先に選ばれている", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("完全に消す");
  await createFromPalette(page, title);
  await waitSaved(page);
  await sideLink(page, title).focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await expect(sideLink(page, title)).toHaveCount(0);
  await waitSaved(page);
  await page.goto("/trash");
  const row = page.locator(".row", { hasText: title });
  await row.getByRole("button", { name: "完全に消す" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("元に戻せません");
  await expect(ask.getByRole("button", { name: "キャンセル" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(ask).toHaveCount(0);
  await expect(row).toBeVisible();
});

test("画像への書き込みを捨てる確認は、Esc で書き込みに戻れる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("書き込み"));
  const png = await page.evaluate<string>(`(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 200; c.getContext("2d").fillRect(0, 0, 400, 200); return c.toDataURL("image/png").split(",")[1]; })()`);
  const { url } = await (await page.request.post("/api/files", { headers: { "x-filename": "a.png" }, data: Buffer.from(png, "base64") })).json();
  await editor(page).click();
  await page.keyboard.insertText(`\n![図](${url})\n\n`);
  await page.locator(".cm-image img").click();
  await page.getByRole("button", { name: "画像に書き込む" }).click();
  const draw = page.getByRole("dialog", { name: "画像に書き込む" });
  const canvas = draw.locator("canvas");
  await expect(canvas).toHaveJSProperty("width", 400);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 60, { steps: 3 });
  await page.mouse.up();
  await expect(draw.getByRole("button", { name: "1つ戻す" })).toBeEnabled();
  await page.keyboard.press("Escape");
  const ask = page.getByRole("alertdialog", { name: "書き込みを捨てて閉じますか？" });
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(draw).toBeVisible();
  await page.keyboard.press("Escape");
  await ask.getByRole("button", { name: "捨てて閉じる" }).click();
  await expect(draw).toHaveCount(0);
});
