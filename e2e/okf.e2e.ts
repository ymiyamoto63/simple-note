import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { chooseAction, createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

test("ページ情報を入れると帯にまとまり、Markdown のファイルにも入る", async ({ page }) => {
  await login(page, "宮本");
  const title = uniqueTitle("認証");
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("本文の1行目");

  await chooseAction(page, "ページ情報");
  const info = page.getByRole("dialog", { name: "ページ情報" });
  await info.getByLabel("種類").fill("設計書");
  await info.getByLabel("状態").selectOption("下書き");
  await info.getByLabel("説明").fill("ログインの流れ: 社内向け");
  // やめると、本文には何も入らない
  await info.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.locator(".cm-okf, .cm-okf-line")).toHaveCount(0);
  await chooseAction(page, "ページ情報");
  await info.getByLabel("種類").fill("設計書");
  await info.getByLabel("状態").selectOption("下書き");
  await info.getByLabel("説明").fill("ログインの流れ: 社内向け");
  await info.getByRole("button", { name: "保存" }).click();
  await expect(info).toHaveCount(0);

  // 帯になる。本文は読める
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

  const download = page.waitForEvent("download");
  await chooseAction(page, "Markdownでダウンロード");
  const text = readFileSync(await (await download).path(), "utf8");
  expect(text).toMatch(new RegExp(`^---\\ntype: 設計書\\ntitle: "${title}"\\nstatus: draft\\ndescription: "ログインの流れ: 社内向け"\\ngenerated: \\{ by: "human:宮本", at: "[^"]+" \\}\\n(x-simple-note-.*\\n)+---\\n先頭 `));
  expect(text.match(/^---$/gm)).toHaveLength(2);

  // 帯を押すと、入れた値で欄が開く。YAML のまま直すこともできる
  await bar.click();
  await expect(info.getByLabel("状態")).toHaveValue("draft");
  await info.getByRole("button", { name: "YAML のまま直す" }).click();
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
  const info = page.getByRole("dialog", { name: "ページ情報" });
  await info.getByLabel("状態").selectOption("確定");
  await info.getByRole("button", { name: "保存" }).click();
  await expect(page.locator(".cm-okf")).toHaveText("ノート確定");
  await expect(editor(page)).toContainText("議題");
});
