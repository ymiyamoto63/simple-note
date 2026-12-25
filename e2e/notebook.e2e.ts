import { expect, test } from "@playwright/test";
import { createFromPalette, login, uniqueTitle, waitSaved } from "./helpers.ts";

// ノートブック（ワークスペースをまとめて切り替える単位）

test("ノートブックを作って切り替えると、左メニューがその中身だけになる", async ({ page }) => {
  await login(page);
  const [design, other, book] = [uniqueTitle("設計"), uniqueTitle("総務"), uniqueTitle("A社")] as [string, string, string];
  for (const [title, ws] of [["設計書", design], ["申請", other]] as const) {
    await createFromPalette(page, uniqueTitle(title));
    await page.locator(".folder-input").fill(ws);
    await page.locator(".folder-input").press("Enter");
  }
  await waitSaved(page);

  const row = (ws: string) => page.locator(`.ws-row[data-ws="${ws}"]`);
  const switcher = page.getByRole("button", { name: /ノートブックを切り替える/ });
  const pick = async (name: string, role: "menuitem" | "menuitemradio" = "menuitemradio") => {
    await switcher.click();
    await page.getByRole(role, { name, exact: true }).click();
  };

  await pick("ノートブックを作る…", "menuitem");
  const dialog = page.getByRole("dialog", { name: "ノートブックを作る" });
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await dialog.getByRole("button", { name: "作る", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("名前を入れてください");
  await dialog.getByRole("textbox").fill(book);
  await dialog.getByRole("checkbox", { name: design }).check();
  await dialog.getByRole("button", { name: "作る", exact: true }).click();

  await expect(switcher).toContainText(book);
  await expect(row(`${book}/${design}`)).toBeVisible();
  await expect(row(other)).toHaveCount(0);
  // 開いているのは、ノートブックの外のページ
  await expect(page.locator(".side-away")).toBeVisible();

  // 開き直しても同じノートブックのまま。新しいページと、追加したワークスペースは、その中にできる
  await waitSaved(page);
  await page.goto("/");
  await expect(switcher).toContainText(book);
  await page.getByRole("button", { name: "新しいページ" }).click();
  await expect(page.locator(".folder-input")).toHaveValue(book);
  await page.getByTitle("ワークスペースを追加").click();
  await page.getByPlaceholder("新しいワークスペースの名前").fill("試験");
  await page.keyboard.press("Enter");
  await expect(row(`${book}/試験`)).toBeVisible();

  // 名前を変えても、見ているのは同じノートブック
  await page.getByRole("button", { name: `ノートブック「${book}」のメニュー` }).click();
  await page.getByRole("menuitem", { name: "名前を変える" }).click();
  await page.locator(".ws-input").fill(`${book}改`);
  await page.keyboard.press("Enter");
  await expect(switcher).toContainText(`${book}改`);
  await expect(row(`${book}改/${design}`)).toBeVisible();

  await pick("すべて");
  await expect(row(other)).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.locator(".palette-input").fill(`${book}改`);
  await page.getByRole("dialog").getByText(`${book}改 に切り替える`).click();
  await expect(row(other)).toHaveCount(0);
});
