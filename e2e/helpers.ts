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

export type SavedPage = { id: string; title: string; body: string; folder: string | null; etag: string };

/** サーバーにページを作り、id を返す（画面から作る流れを確かめない時に使う） */
export async function putPage(request: APIRequestContext, title: string, body: string, folder: string | null = null): Promise<string> {
  const id = `01${Math.random().toString(36).slice(2, 12).padEnd(10, "0").toUpperCase()}ABCDEFGH`;
  const res = await request.put(`/api/pages/${id}`, { data: { title, body, folder, baseEtag: null } });
  expect(res.ok()).toBe(true);
  return id;
}

/** サーバーにある今のページ。消されていれば undefined */
export async function savedPage(request: APIRequestContext, id: string): Promise<SavedPage | undefined> {
  const { pages } = (await (await request.get("/api/pages?since=0")).json()) as { pages: SavedPage[] };
  return pages.find((p) => p.id === id);
}

/** 今の版の続きとして、サーバーのページの本文を書き換える */
export async function rewrite(request: APIRequestContext, id: string, change: (body: string) => string) {
  const p = await savedPage(request, id);
  if (!p) throw new Error(`ページがサーバーに無い: ${id}`);
  const res = await request.put(`/api/pages/${id}`, { data: { title: p.title, body: change(p.body), folder: p.folder, baseEtag: p.etag } });
  expect(res.ok()).toBe(true);
}

/** ページの … メニューから選ぶ。最初の一覧に無ければ「ほかの操作…」の中を見る。消す時の確認には「削除」で答える */
export async function chooseAction(page: Page, name: string | RegExp) {
  await page.locator(".page-meta").getByTitle("メニュー", { exact: true }).click();
  const menu = page.locator(".page-menu");
  await expect(menu).toBeVisible();
  const action = menu.getByRole("button", { name, exact: true });
  if (!(await action.count())) await menu.getByRole("button", { name: "ほかの操作…" }).click();
  await action.click();
  if (name === "ゴミ箱へ移動") await page.getByRole("alertdialog").getByRole("button", { name: "削除", exact: true }).click();
}
