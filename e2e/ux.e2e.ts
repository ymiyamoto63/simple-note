import { devices, expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

const palette = (page: Page) => page.getByRole("button", { name: /ページを開く・作る/ });
const folder = (page: Page) => page.locator(".folder-input");

async function write(page: Page, title: string, body: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(body);
  await waitSaved(page);
}

test("本文だけにある言葉を検索して Enter を押すと、新しく作らずにそのページを開く", async ({ page }) => {
  await login(page);
  const word = uniqueTitle("合言葉");
  const title = uniqueTitle("本文にある");
  await write(page, title, `ここに${word}がある`);
  await page.locator(".brand").click();
  // 検索が終わるのを待たずに押しても同じ
  await palette(page).click();
  await page.locator(".palette-input").fill(word);
  await page.keyboard.press("Enter");
  await expect(page.locator(".title-input")).toHaveValue(title);
  await expect(page.locator(".cm-hit")).toHaveText(word);
  // Ctrl+Enter なら、見つかっていても新しく作る
  await page.keyboard.press("Control+k");
  await page.locator(".palette-input").fill(word);
  await expect(page.locator(".palette-item.kind-hit")).toHaveCount(1);
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".title-input")).toHaveValue(word);
});

test("中身のあるページは読む状態で開き、Enter で書き始める", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("読む");
  await write(page, title, "はじめの行\n\n最後の行");
  await page.reload();
  await expect(editor(page)).toContainText("最後の行");
  const before = await editor(page).innerText();
  await page.keyboard.type("xyz");
  expect(await editor(page).innerText()).toBe(before);
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("textbox", { name: "ページ内を検索" })).toBeFocused();
  await page.reload();
  await expect(editor(page)).toContainText("最後の行");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("書けた");
  await expect(editor(page)).toContainText("書けた");
  // 作成日時の行は壊さない
  await expect(editor(page).locator(".cm-line").first()).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("⋯ とお知らせは、Esc でも外側のクリックでも閉じる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("閉じる"));
  for (const [button, pop] of [
    [page.getByTitle("メニュー", { exact: true }), page.locator(".page-meta .menu")],
    [page.locator(".notice-btn"), page.locator(".notice-pop")],
  ] as const) {
    await button.click();
    await expect(pop).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pop).toHaveCount(0);
    await button.click();
    await expect(pop).toBeVisible();
    await editor(page).click();
    await expect(pop).toHaveCount(0);
    await button.click();
    await button.click();
    await expect(pop).toHaveCount(0);
  }
});

test("新しいページは、見ているページと同じワークスペースにできる", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "新しいページ" }).click();
  await expect(folder(page)).toHaveValue("");
  const ws = uniqueTitle("部屋");
  await folder(page).fill(ws);
  await folder(page).press("Enter");
  const first = page.url();
  await page.getByRole("button", { name: "新しいページ" }).click();
  await expect(page).not.toHaveURL(first);
  await expect(folder(page)).toHaveValue(ws);
  await createFromPalette(page, uniqueTitle("検索から"));
  await expect(folder(page)).toHaveValue(ws);
});

test("ワークスペースの操作は ⋯ から選べる", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "新しいページ" }).click();
  const ws = uniqueTitle("改名前");
  await folder(page).fill(ws);
  await folder(page).press("Enter");
  const row = page.locator(`[data-ws="${ws}"]`);
  await row.hover();
  await row.getByRole("button", { name: /のメニュー$/ }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["まとめを見る", "このワークスペースを見守る", "名前を変える", "この中にワークスペースを作る", "この中に Markdown を取り込む", "ノートブックにする", "ワークスペースを削除"]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await row.getByRole("button", { name: /のメニュー$/ }).click();
  await menu.getByRole("menuitem", { name: "名前を変える" }).click();
  const next = uniqueTitle("改名後");
  await page.locator(".ws-input").fill(next);
  await page.locator(".ws-input").press("Enter");
  await expect(folder(page)).toHaveValue(next);
});

test("ワークスペースを、一覧の下のボタン・行の ＋・検索欄から追加できる", async ({ page }) => {
  await login(page);
  const nameInput = page.locator(".ws-input");
  const top = uniqueTitle("追加");
  await page.locator(".ws-add").click();
  await nameInput.fill(top);
  await nameInput.press("Enter");

  const row = page.locator(`[data-ws="${top}"]`);
  const make = row.getByRole("button", { name: `「${top}」の中に作る` });
  await row.hover();
  await make.click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["この中にページを作る", "この中にワークスペースを作る"]);
  await page.getByRole("menuitem", { name: "この中にワークスペースを作る" }).click();
  await nameInput.fill("子");
  await nameInput.press("Enter");
  await expect(page.locator(`[data-ws="${top}/子"]`)).toBeVisible();
  await expect(page).not.toHaveURL(/\/p\//); // ページは作らない

  await row.hover();
  await make.click();
  await page.getByRole("menuitem", { name: "この中にページを作る" }).click();
  await expect(folder(page)).toHaveValue(top);

  // 左メニューを隠していても、検索欄から呼べば出てくる
  await page.getByRole("button", { name: "ワークスペースを開く・閉じる" }).click();
  await expect(page.locator(".sidebar")).toBeHidden();
  await page.keyboard.press("Control+k");
  await page.locator(".palette-input").fill("ワークスペース");
  await page.getByRole("dialog").getByText(`「${top}」の中にワークスペースを追加`).click();
  await expect(nameInput).toBeFocused();
  await nameInput.fill("検索から");
  await nameInput.press("Enter");
  await expect(page.locator(`[data-ws="${top}/検索から"]`)).toBeVisible();

  // ページが無くなっても、開き直しても残る。削除すれば消える
  await folder(page).fill("");
  await folder(page).press("Enter");
  await expect(row.locator(".ws-count")).toHaveText("0");
  await waitSaved(page);
  await page.reload();
  await expect(row).toBeVisible();
  const child = page.locator(`[data-ws="${top}/子"]`);
  await child.getByRole("button", { name: `ワークスペース「${top}/子」`, exact: true }).focus();
  await page.keyboard.press("Delete");
  await page.getByRole("alertdialog").getByRole("button", { name: "削除" }).click();
  await expect(child).toHaveCount(0);
  await expect(row).toBeVisible();
});

test("右クリックで切り取り・コピー・貼り付けができ、Ctrl+B で太字になる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await write(page, uniqueTitle("右クリック"), "\nりんご\n");
  const line = editor(page).getByText("りんご", { exact: true });
  const item = (name: string) => page.getByRole("menuitem", { name, exact: true });
  await line.click({ button: "right" });
  await expect(page.locator(".ctx-edit button").first()).toBeDisabled();
  await page.keyboard.press("Escape");
  await line.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await line.click({ button: "right" });
  await expect(page.getByRole("menu")).toContainText("Copilot（選択した部分）");
  await item("切り取り").click();
  await expect(editor(page)).not.toContainText("りんご");
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe("りんご");
  await editor(page).locator(".cm-line").last().click({ button: "right" });
  await item("貼り付け").click();
  await expect(editor(page)).toContainText("りんご");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Control+b");
  await expect(editor(page).locator(".cm-strong")).toHaveText("**りんご**");
  await page.keyboard.press("Control+b");
  await expect(editor(page).locator(".cm-strong")).toHaveCount(0);
});

test.describe("スマホ", () => {
  const { defaultBrowserType: _, ...pixel } = devices["Pixel 7"];
  test.use(pixel);

  test("横長の表があっても文章は画面の幅で折り返し、書いている間は書式のボタンが出る", async ({ page }) => {
    await login(page);
    const cols = Array.from({ length: 8 }, (_, i) => `長い見出し${i}`);
    await write(page, uniqueTitle("表"), `\n${"文章が画面の右で切れないこと。".repeat(8)}\n\n| ${cols.join(" | ")} |\n|${" --- |".repeat(8)}\n| ${cols.join(" | ")} |\n\n終わり`);
    const text = editor(page).locator(".cm-line", { hasText: "文章が" });
    const box = (await text.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    // 表は自分の中で横に動く（横に送るのは表の部分。道具の行を重ねて出せるよう枠は切り取らない）
    expect(await page.evaluate(`(() => { const w = document.querySelector(".cm-table-wrap .cm-table-grid"); return w.scrollWidth > w.clientWidth; })()`)).toBe(true);

    const bar = page.getByRole("toolbar", { name: "書式" });
    await page.reload();
    await expect(text).toBeVisible();
    await expect(bar).toHaveCount(0); // 読んでいる間は出ない
    await editor(page).getByText("終わり").tap();
    await expect(bar).toBeVisible();
    await bar.getByRole("button", { name: "チェック" }).tap();
    await expect(editor(page).locator(".cm-task, .cm-line:has-text('- [ ] 終わり')").first()).toBeVisible();
    await expect(editor(page)).toBeFocused();
    await page.locator(".title-input").tap();
    await expect(bar).toHaveCount(0);
  });
});
