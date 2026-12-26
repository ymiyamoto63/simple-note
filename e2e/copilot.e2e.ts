import { expect, test, type Page } from "@playwright/test";
import { chooseAction, createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

/** Copilot は開かず、渡した文をクリップボードで確かめて、答えを貼り戻す */
test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript("window.open = () => null");
  await login(page);
});

async function write(page: Page, title: string, body: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(body);
  await waitSaved(page);
}
const body = (page: Page) => page.evaluate<string>(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id))?.body)`);
const clip = (page: Page) => page.evaluate<string>("navigator.clipboard.readText()");
async function answer(page: Page, text: string) {
  await page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`);
  await page.getByRole("textbox", { name: "Copilot の答え" }).focus();
  await page.keyboard.press("Control+v");
}
async function start(page: Page, label: string) {
  await chooseAction(page, label);
}
const send = async (page: Page) => {
  await page.getByRole("button", { name: "コピーして Copilot を開く" }).click();
  await expect(page.getByRole("status").filter({ hasText: "コピーしました" })).toBeVisible();
  return clip(page);
};

test("設計書の指摘をページに足す", async ({ page }) => {
  await write(page, uniqueTitle("設計書"), "## API\n\n注文を登録する");
  await start(page, "設計書をレビューする");
  expect(await send(page)).toContain("注文を登録する");
  await answer(page, "```markdown\n## レビュー指摘\n- [ ] 【API】失敗時の扱いが無い → 書く\n```");
  await page.getByRole("button", { name: "1件を取り込む" }).click();
  await waitSaved(page);
  await expect.poll(() => body(page)).toContain("## レビュー指摘\n\n- [ ] 【API】失敗時の扱いが無い → 書く");
});

test("ワークスペースの近況を渡し、週報を同じワークスペースに作る", async ({ page }) => {
  const ws = uniqueTitle("案件");
  await write(page, uniqueTitle("定例"), "## 未決事項\n\n- 予算の上限\n\n## やること\n\n- [ ] 見積もりを送る 〆2020/1/10");
  await page.locator(".folder-input").fill(ws);
  await page.locator(".folder-input").press("Enter");
  await waitSaved(page);
  await page.goto(`/w/${encodeURIComponent(ws)}`);
  await page.getByRole("button", { name: "近況をまとめる" }).click();
  const sent = await send(page);
  expect(sent).toContain("週報を書いてください");
  expect(sent).toMatch(/期限切れのやること：\n- 見積もりを送る/);
  expect(sent).toMatch(/未決事項：\n- 予算の上限/);
  await answer(page, "## 今週の動き\n\n見積もりが遅れている");
  await expect(page.locator(".title-input")).toHaveValue(new RegExp(`^${ws} 週報 \\d{4}-\\d{2}-\\d{2}$`));
  await expect(page.locator(".folder-input")).toHaveValue(ws);
});
