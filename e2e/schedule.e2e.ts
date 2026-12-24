import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

test("表を予定表で見て、行を押すと表に戻って日付を直せる。本文は変わらない", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("予定"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n/wbs");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "予定表" }).click();
  const input = page.locator(".cm-cell-input");
  await expect(input).toHaveValue("要件定義"); // 最初の作業の名前から直せる
  await page.keyboard.press("Escape");
  await waitSaved(page);
  const saved = () => page.evaluate(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id)).body)`) as Promise<string>;
  const before = await saved();

  await page.locator(".cm-table-wrap").hover();
  await page.getByRole("button", { name: "予定表", exact: true }).click();
  const chart = page.locator(".cm-schedule");
  await expect(chart.locator(".is-task")).toHaveCount(3);
  await expect(chart.locator(".is-milestone")).toHaveCount(2);
  await expect(chart.locator(".is-group")).toHaveCount(2);
  await expect(chart.locator(".cm-sch-today")).toHaveCount(1);
  await expect(page.locator(".cm-table")).toBeHidden();
  expect(await saved()).toBe(before);

  await chart.locator(".cm-sch-row", { hasText: "基本設計" }).click();
  await expect(chart).toHaveCount(0);
  await expect(input).toHaveAttribute("aria-label", "3行目・4列目");
  await page.keyboard.type("読めない日付");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.locator(".cm-table-wrap").hover();
  await page.getByRole("button", { name: "予定表", exact: true }).click();
  await expect(chart.locator(".is-bad")).toContainText("日付を確認");
  await page.getByRole("button", { name: "表に戻る" }).click();
  await expect(page.locator(".cm-table")).toBeVisible();
});
