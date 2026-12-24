import { expect, type Page } from "@playwright/test";

/** 名前を入れて使い始める（ブラウザごとに一度だけ聞かれる） */
export async function login(page: Page, name = "テスト") {
  await page.goto("/");
  await page.getByPlaceholder("例：宮本").fill(name);
  await page.getByRole("button", { name: "はじめる" }).click();
  // テストどうしでデータを共有するので、同じ名前がすでに使われていることがある
  const mine = page.getByRole("button", { name: /これは自分です/ });
  const home = page.locator(".home, .page").first();
  await expect(mine.or(home)).toBeVisible();
  if (await mine.isVisible()) await mine.click();
  // 名前を決めると読み込み直すので、入力欄が消えただけでは、まだ画面が動いていないことがある
  await expect(home).toBeVisible();
}

/** 他のテストとサーバーのデータを共有するので、ページ名は毎回変える */
export const uniqueTitle = (label: string) => `${label}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 検索パレット（Ctrl+K）から名前でページを作る */
export async function createFromPalette(page: Page, title: string) {
  await page.getByRole("button", { name: /ページを開く・作る/ }).click();
  const input = page.getByRole("dialog", { name: "ページを開く" }).locator(".palette-input");
  await input.fill(title);
  await input.press("Enter");
  await expect(page).toHaveURL(/\/p\//);
  await expect(page.locator(".title-input")).toHaveValue(title);
}

export const editor = (page: Page) => page.locator(".editor-host .cm-content");

export async function waitSaved(page: Page) {
  await expect(page.locator(".save-dot")).toHaveClass(/is-saved/);
}
