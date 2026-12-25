import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle } from "./helpers.ts";

const KINDS = ["フローチャート", "ER図", "アーキテクチャ図", "シーケンス図", "状態遷移図", "ガントチャート"];

const option = (page: Page, text: string | RegExp) => page.locator(".cm-tooltip-autocomplete li", { hasText: text });

test("図の種類を選ぶとひな形が入り、どれも描ける", async ({ page }) => {
  await login(page);
  for (const kind of KINDS) {
    await createFromPalette(page, uniqueTitle(kind));
    await editor(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n/図");
    await option(page, /^図/).click();
    await option(page, kind).click();
    await page.keyboard.press("Control+End"); // 図の外に出ると描かれる
    await expect(page.locator(".cm-mermaid svg").first()).toBeVisible();
    await expect(page.locator(".cm-mermaid.is-error")).toHaveCount(0);
  }
});

test("図はクリックで拡大し、編集はボタンから", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("図の拡大"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n/er");
  await option(page, "ER図").click();
  await expect(editor(page)).toContainText("erDiagram");
  await page.keyboard.press("Control+End");
  const diagram = page.locator(".cm-mermaid");
  await expect(diagram).toHaveCount(1); // カーソルが中にある間は文字のまま
  await diagram.locator("svg").click();
  const view = page.getByRole("dialog", { name: "図" });
  const width = async () => (await view.locator(".diagram-view-svg").boundingBox())!.width;
  const before = await width();
  await view.getByRole("button", { name: "拡大" }).click();
  expect(await width()).toBeGreaterThan(before);
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  await expect(editor(page)).not.toContainText("erDiagram");
  await diagram.hover();
  await page.getByRole("button", { name: "編集", exact: true }).click();
  await expect(editor(page)).toContainText("erDiagram");
});

test("開発文書のテンプレートから始められる", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("判断");
  await createFromPalette(page, title);
  await page.getByRole("button", { name: "ほかのテンプレート…" }).click();
  await page.getByRole("button", { name: "設計判断の記録" }).click();
  await expect(page.locator(".title-input")).toHaveValue(title);
  await expect(editor(page)).toContainText("比べた案");
  await expect(editor(page)).not.toContainText("{{");
  await expect(page.locator(".templates")).toHaveCount(0);
});
