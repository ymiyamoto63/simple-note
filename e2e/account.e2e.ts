import { expect, type Page, test } from "@playwright/test";
import { createFromPalette, editor, login, signIn, uniqueTitle, waitSaved } from "./helpers.ts";

const PASSWORD = "correct horse";
const address = () => `${Math.random().toString(36).slice(2)}@example.com`;
async function enter(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}
async function join(page: Page, name: string, email: string) {
  await page.getByRole("button", { name: "はじめての方は" }).click();
  await page.getByLabel("お名前").fill(name);
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(PASSWORD);
  await page.getByRole("button", { name: "アカウントを作って始める" }).click();
}

test("アカウントを作ると開いていたページから始まり、ログアウトすると手元のページも消える", async ({ page, request }) => {
  await signIn(request, "書く人");
  const id = `01${Math.random().toString(36).slice(2, 12).toUpperCase()}ABCDEFGH`;
  const title = uniqueTitle("共有されたページ");
  await request.put(`/api/pages/${id}`, { data: { title, body: "本文", baseEtag: null } });

  await page.goto(`/p/${id}`);
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  await expect(page.getByRole("button", { name: "新しいページ" })).toBeHidden();
  const email = address();
  const name = uniqueTitle("新人");
  await join(page, name, email);
  await expect(page.locator(".title-input")).toHaveValue(title);

  await page.getByRole("button", { name: `${name}さんのメニュー` }).click();
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  const left = `new Promise((ok) => { const r = indexedDB.open("light-notes-v3"); r.onsuccess = () => { const q = r.result.transaction("pages").objectStore("pages").count(); q.onsuccess = () => ok(q.result); }; })`;
  await expect.poll(() => page.evaluate(left).catch(() => "読み込み直している")).toBe(0);

  await enter(page, email, "wrong wrong");
  await expect(page.getByRole("alert")).toContainText("メールアドレスかパスワードが違います");
  await enter(page, email);
  await expect(page.getByRole("button", { name: `${name}さんのメニュー` })).toBeVisible();
  await expect(page.locator(".title-input")).toHaveValue(title);
});

test("プロファイルを書き換えると、ほかの人のメンバーの一覧に出る。使われている名前には変えられない", async ({ page, browser }) => {
  const taken = uniqueTitle("田中");
  await login(page, taken);
  const id = `01${Math.random().toString(36).slice(2, 12).toUpperCase()}ABCDEFGH`;
  const rank = uniqueTitle("ランク");
  await page.request.put(`/api/pages/${id}`, { data: { title: uniqueTitle("架空の") + "単価表", body: `| ランク | 単価 |\n| --- | --- |\n| ${rank}/${rank}乙 | 100 |`, baseEtag: null } });
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await login(p2, uniqueTitle("別人"));
  await p2.getByRole("button", { name: "さんのメニュー" }).click();
  await p2.getByRole("button", { name: "プロファイル", exact: true }).click();
  await p2.getByLabel("お名前").fill(taken);
  await p2.getByRole("button", { name: "保存する" }).click();
  await expect(p2.getByRole("alert")).toContainText("すでに使っています");
  const next = `${taken}（営業）`;
  await p2.getByLabel("お名前").fill(next);
  await p2.getByLabel("部署").fill("営業部");
  await p2.getByLabel("ランク").selectOption(`${rank}乙`);
  await p2.getByRole("button", { name: "保存する" }).click();
  await expect(p2.locator(".toast")).toContainText("保存しました");
  // 縦長の写真も正方形に縮めて送る。読めない物は断る
  const face = p2.locator(".account-btn img");
  await p2.getByLabel("プロファイル画像").setInputFiles({ name: "memo.png", mimeType: "image/png", buffer: Buffer.from("画像ではない") });
  await expect(p2.getByRole("alert")).toContainText("読めませんでした");
  await expect(face).toBeHidden();
  await p2.getByLabel("プロファイル画像").setInputFiles({ name: "face.png", mimeType: "image/png", buffer: await p2.screenshot({ clip: { x: 0, y: 0, width: 200, height: 500 } }) });
  await expect.poll(() => face.evaluate((el) => [(el as any).naturalWidth, (el as any).naturalHeight])).toEqual([256, 256]);
  await p2.getByRole("link", { name: "サクノ" }).first().click();
  await expect(p2.locator(".home-foot")).toContainText(next);
  await other.close();

  await page.goto("/members");
  await expect(page.locator(".member", { hasText: next })).toContainText(`営業部・${rank}乙`);
  await expect(page.locator(".member", { hasText: next }).locator("img")).toBeVisible();
});

test("書いている途中でログインが切れても、ログインし直すと続きが届く", async ({ page, context }) => {
  const name = uniqueTitle("途中の人");
  await login(page, name);
  await createFromPalette(page, uniqueTitle("途中"));
  await waitSaved(page);
  const url = page.url();
  await context.clearCookies();
  await editor(page).click();
  await page.keyboard.insertText("切れた後に書いた分");
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  await expect(page.locator(".welcome-note")).toContainText("1 件");
  // 手元に残ったページを、ログインせずに探せない
  await expect(page.getByRole("button", { name: /ページを開く・作る/ })).toBeHidden();
  await page.keyboard.press("Control+k");
  await expect(page.locator(".palette-input")).toBeHidden();
  await enter(page, await page.getByLabel("メールアドレス").inputValue(), "e2e password");
  await expect(editor(page)).toContainText("切れた後に書いた分");
  await waitSaved(page);
  await expect.poll(async () => (await (await page.request.get("/api/pages")).json()).pages.find((p: { id: string }) => url.endsWith(p.id)).body).toContain("切れた後に書いた分");
});

test("名前だけで使っていた端末は、その名前でアカウント作りから始まる", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  const name = uniqueTitle("前からの人");
  await page.evaluate((v) => new Promise<void>((ok) => {
    const r = (globalThis as any).indexedDB.open("light-notes-v3");
    r.onsuccess = () => {
      const tx = r.result.transaction("kv", "readwrite");
      tx.objectStore("kv").put(v, "me");
      tx.oncomplete = () => ok();
    };
  }), name);
  await page.reload();
  await expect(page.getByRole("heading", { name: "アカウントを作る" })).toBeVisible();
  await expect(page.getByLabel("お名前")).toHaveValue(name);
});
