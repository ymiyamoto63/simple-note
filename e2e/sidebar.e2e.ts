import { devices, expect, type Page, test } from "@playwright/test";
import { login, putPage, savedPage, uniqueTitle, waitSaved } from "./helpers.ts";

const wsRow = (page: Page, path: string) => page.locator(`[data-ws="${path}"]`);
const wsButton = (page: Page, path: string) => wsRow(page, path).getByRole("button", { name: `ワークスペース「${path}」`, exact: true });

test("ワークスペースの名前を変えると、中の段のページも付いてくる。消してもページは一段上に残る", async ({ page }) => {
  await login(page);
  const top = uniqueTitle("案件");
  const inTop = await putPage(page.request, uniqueTitle("直下"), "あ", top);
  const deep = await putPage(page.request, uniqueTitle("奥"), "い", `${top}/設計/画面`);
  await expect(wsRow(page, top).locator(".ws-count")).toHaveText("2");

  const next = uniqueTitle("改名");
  await wsButton(page, top).dblclick();
  await page.locator(".ws-input").fill(next);
  await page.locator(".ws-input").press("Enter");
  await expect(wsRow(page, next)).toBeVisible();
  await expect(wsRow(page, top)).toHaveCount(0);
  await waitSaved(page);
  expect((await savedPage(page.request, inTop))?.folder).toBe(next);
  expect((await savedPage(page.request, deep))?.folder).toBe(`${next}/設計/画面`);

  if ((await wsButton(page, next).getAttribute("aria-expanded")) === "false") await wsButton(page, next).click();
  await wsButton(page, `${next}/設計`).focus();
  await page.keyboard.press("Delete");
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("一段上へ移ります");
  await ask.getByRole("button", { name: "削除" }).click();
  await expect(wsRow(page, `${next}/設計`)).toHaveCount(0);
  await expect(wsRow(page, `${next}/画面`)).toBeVisible();
  await waitSaved(page);
  expect((await savedPage(page.request, deep))?.folder).toBe(`${next}/画面`);
  await page.reload();
  await expect(wsRow(page, `${next}/画面`)).toBeVisible();
});

test("選んだページを、別のワークスペースへコピーして貼り付けられる", async ({ page }) => {
  await login(page);
  const from = uniqueTitle("写し元");
  const to = uniqueTitle("貼り先");
  const titles = [uniqueTitle("写す1"), uniqueTitle("写す2")];
  const ids = [await putPage(page.request, titles[0]!, "一", from), await putPage(page.request, titles[1]!, "二", from)];
  await putPage(page.request, uniqueTitle("前からある"), "三", to);
  await wsButton(page, from).click();
  const side = page.locator(".sidebar");
  for (const t of titles) await side.getByRole("link", { name: t, exact: true }).click({ modifiers: ["Control"] });
  await page.keyboard.press("Control+c");
  await expect(page.locator(".toast")).toContainText("2ページをコピーしました");
  await wsButton(page, to).click();
  await expect(side.locator(".ws-paste-bar")).toContainText(to);
  await page.keyboard.press("Control+v");
  const node = page.locator(`[data-node="${to}"]`);
  for (const t of titles) await expect(node.getByRole("link", { name: `${t} のコピー`, exact: true })).toBeVisible();
  await expect(wsRow(page, to).locator(".ws-count")).toHaveText("3");
  await waitSaved(page);
  for (const id of ids) expect((await savedPage(page.request, id))?.folder).toBe(from);
});

test("左メニューの幅と、隠したことは、開き直しても残る", async ({ page }) => {
  await login(page);
  const side = page.locator(".sidebar");
  const width = async () => (await side.boundingBox())?.width ?? 0;
  const before = await width();
  await page.getByRole("separator", { name: "サイドメニューの幅" }).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(width).toBe(before + 50);
  await page.reload();
  await expect.poll(width).toBe(before + 50);
  const toggle = page.getByRole("button", { name: "ワークスペースを開く・閉じる" });
  await toggle.click();
  await expect(side).toBeHidden();
  await page.reload();
  await expect(page.locator(".home")).toBeVisible();
  await expect(side).toBeHidden();
  await toggle.click();
  await expect(side).toBeVisible();
});

test.describe("スマホ", () => {
  const { defaultBrowserType: _, ...pixel } = devices["Pixel 7"];
  test.use(pixel);

  test("☰ で左メニューを引き出し、ページを選ぶか外側を押すと閉じる", async ({ page }) => {
    await login(page);
    const title = uniqueTitle("スマホで開く");
    const ws = uniqueTitle("棚");
    await putPage(page.request, title, "本文", ws);
    const side = page.locator(".sidebar");
    const toggle = page.getByRole("button", { name: "ワークスペースを開く・閉じる" });
    await expect(side).not.toBeInViewport();
    await toggle.tap();
    await expect(side).toBeInViewport();
    await wsButton(page, ws).tap();
    await side.getByRole("link", { name: title, exact: true }).tap();
    await expect(page.locator(".title-input")).toHaveValue(title);
    await expect(side).not.toBeInViewport();
    await toggle.tap();
    await expect(side).toBeInViewport();
    const { width, height } = page.viewportSize()!;
    await page.touchscreen.tap(width - 5, height / 2);
    await expect(side).not.toBeInViewport();
  });
});
