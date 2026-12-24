import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

test("ページ情報（OKF）を書くと帯にまとまり、Markdown のファイルにも入る", async ({ page }) => {
  await login(page, "宮本");
  const title = uniqueTitle("認証");
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("本文の1行目");

  await page.getByRole("button", { name: "メニュー", exact: true }).click();
  await page.getByRole("button", { name: "ページ情報（OKF）" }).click();
  // 種類の候補から選ぶ
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "設計書" }).click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.type("ログインの流れ: 社内向け");
  await expect(page.locator(".cm-okf-line")).toHaveCount(5);

  // 外に出ると帯になる。本文は読める
  await page.keyboard.press("Control+End");
  const bar = page.locator(".cm-okf");
  await expect(bar).toHaveText("設計書下書きログインの流れ: 社内向け");
  await expect(page.locator(".cm-note-stamp")).toHaveCount(1);
  await expect(editor(page)).toContainText("本文の1行目");
  await waitSaved(page);

  // 開き直しても帯のまま。題名から Enter で書き始めても、メタデータの前には入らない
  await page.reload();
  await expect(bar).toBeVisible();
  await page.locator(".title-input").press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("先頭 ");
  await expect(bar).toBeVisible();
  await waitSaved(page);

  await page.getByRole("button", { name: "メニュー", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdownでダウンロード" }).click();
  const text = readFileSync(await (await download).path(), "utf8");
  expect(text).toMatch(new RegExp(`^---\\ntype: 設計書\\ntitle: "${title}"\\ndescription: "ログインの流れ: 社内向け"\\nstatus: draft\\ngenerated: \\{ by: "human:宮本", at: "[^"]+" \\}\\n(x-simple-note-.*\\n)+---\\n先頭 `));
  expect(text.match(/^---$/gm)).toHaveLength(2);

  // 帯を押すと元の YAML に戻る
  await bar.click();
  await expect(page.locator(".cm-okf-line")).toHaveCount(5);
  await expect(bar).toHaveCount(0);
});

test("/okf でもページ情報を入れられ、区切り線で始まるページは変わらない", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("区切り"));
  await editor(page).click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("---\n議題\n---\n");
  await expect(page.locator(".cm-okf, .cm-okf-line")).toHaveCount(0);
  await page.keyboard.type("/okf");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "ページ情報" }).click();
  await expect(page.locator(".cm-okf-line")).toHaveCount(5);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+End");
  await expect(page.locator(".cm-okf")).toHaveText("ノート下書き");
  await expect(editor(page)).toContainText("議題");
});
