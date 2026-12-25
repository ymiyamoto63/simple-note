import { createHash } from "node:crypto";
import { type APIRequestContext, expect, type Page } from "@playwright/test";

const PASSWORD = "e2e password";

/** その名前の人としてログインする。テストどうしでデータを共有するので、アカウントがもうあればそれを使う */
export async function signIn(request: APIRequestContext, name: string) {
  const data = { email: `${createHash("sha256").update(name).digest("hex").slice(0, 24)}@example.com`, password: PASSWORD, name };
  const made = await request.post("/api/accounts", { data });
  if (!made.ok()) expect((await request.post("/api/session", { data })).ok()).toBe(true);
}

/** ログインして使い始める。画面からの登録とログインは account.e2e.ts で確かめる */
export async function login(page: Page, name = "テスト") {
  await signIn(page.request, name);
  await page.goto("/");
  await expect(page.locator(".home, .page").first()).toBeVisible();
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
