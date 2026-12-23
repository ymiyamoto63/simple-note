import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

test("大きすぎて保存できないページは、保存の印から理由が分かり、開ける", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("保存失敗");
  await createFromPalette(page, title);
  await waitSaved(page);
  const url = page.url();
  await page.route("**/api/pages/*", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 413, json: { error: "too large" } }) : route.continue()));
  await editor(page).click();
  await page.keyboard.type("届かない本文");

  const status = page.getByRole("button", { name: "保存できていません 1件" });
  await expect(status).toBeVisible();
  await page.goto("/");
  await status.click();
  const row = page.locator(".save-pop .notice-item").filter({ hasText: title });
  await expect(row).toContainText("大きすぎて保存できません");
  await row.click();
  await expect(page).toHaveURL(url);

  await page.unroute("**/api/pages/*");
  await status.click();
  await page.getByRole("button", { name: "もう一度送る" }).click();
  await expect(page.locator(".save-pop")).toContainText("すべて保存しました");
  await waitSaved(page);
});

test("画像のアップロード中に別のページへ移っても、画像は元のページに残る", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("画像");
  await createFromPalette(page, title);
  await expect(editor(page)).toBeVisible(); // エディタが出る前に落とすと受け取れない
  const url = page.url();
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/files", async (route) => {
    await held;
    await route.continue();
  });
  const started = page.waitForRequest("**/api/files");
  await page.evaluate(`(() => {
    const dt = new DataTransfer();
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    dt.items.add(new File([png], "zu.png", { type: "image/png" }));
    document.querySelector(".page").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  })()`);
  await started;
  await page.locator(".brand").click();
  await expect(page.locator(".home")).toBeVisible();
  release();
  await waitSaved(page);
  const id = new URL(url).pathname.slice(3);
  const all = (await (await page.request.get("/api/pages?since=0")).json()) as { pages: { id: string; body: string }[] };
  expect(all.pages.find((p) => p.id === id)?.body).toMatch(/!\[zu\.png\]\(\/f\/[0-9a-f]{32}\.\w+\)/);
});
