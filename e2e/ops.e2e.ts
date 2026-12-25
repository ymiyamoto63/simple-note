import { expect, test } from "@playwright/test";
import { login, putPage, uniqueTitle } from "./helpers.ts";

test("画面のエラーをサーバーへ1回だけ送る。CodeMirror から渡る例外も拾い、通信の失敗は送らない", async ({ page }) => {
  await login(page);
  const got: { message: string; path: string }[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/errors")) got.push(r.postDataJSON() as { message: string; path: string });
  });
  const id = await putPage(page.request, uniqueTitle("エラー"), "本文");
  await page.goto(`/p/${id}`);
  await expect(page.locator(".save-dot")).toHaveClass(/is-saved/);
  const sent = page.waitForResponse((r) => r.url().endsWith("/api/errors") && r.status() === 204);
  // CodeMirror の部品が壊れた時の呼び方（@codemirror/view の logException）
  await page.evaluate(`for (let i = 0; i < 2; i++) window.onerror("x", "CodeMirror plugin crashed", undefined, undefined, new Error("部品が壊れた"))`);
  await sent;
  await page.evaluate(`Promise.reject(new TypeError("Failed to fetch")); reportError(new Error("画面が壊れた"))`);
  await expect.poll(() => got.map((g) => g.message)).toEqual(["Error: 部品が壊れた", "Error: 画面が壊れた"]);
  expect(got[0]?.path).toBe(`/p/${id}`);
});
