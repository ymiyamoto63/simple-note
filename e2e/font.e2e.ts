import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

test.use({ serviceWorkers: "block" }); // フォントの届く時を route で決めるため

test("フォントは社内サーバーから、画面に出た字の分だけ届く", async ({ page }) => {
  const got: string[] = [];
  page.on("request", (r) => void (r.resourceType() === "font" && got.push(r.url())));
  await login(page);
  await expect.poll(() => page.evaluate(`[...document.fonts].some((f) => f.family.includes("LINE Seed JP") && f.status === "loaded")`)).toBe(true);
  expect(got.every((u) => new URL(u).origin === new URL(page.url()).origin && u.endsWith(".woff2"))).toBe(true);
  expect(got.length).toBeLessThan(80); // 2つの太さで全部だと248
});

test("フォントが後から届いても、カーソルは文字の終わりに付いてくる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("フォント"));
  await waitSaved(page);
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/*.woff2", async (route) => {
    await held;
    await route.continue();
  });
  await page.reload({ waitUntil: "commit" }); // フォントを待たせている間は load にならない
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("iiiiiiiiii WWWWWWWWWW Release 2026");
  const spot = () =>
    page.evaluate(`(() => {
      const line = [...document.querySelectorAll(".editor-host .cm-line")].find((l) => l.textContent?.includes("WWWW"));
      const range = document.createRange();
      range.selectNodeContents(line);
      const end = range.getBoundingClientRect().right;
      return { end, gap: Math.abs(document.querySelector(".cm-cursor-primary").getBoundingClientRect().left - end) };
    })()`) as Promise<{ end: number; gap: number }>;
  await expect.poll(async () => (await spot()).gap).toBeLessThan(2);
  const before = (await spot()).end;
  release();
  await expect.poll(async () => Math.abs((await spot()).end - before)).toBeGreaterThan(3); // 幅が変わった＝切り替わった
  await expect.poll(async () => (await spot()).gap).toBeLessThan(2);
});
