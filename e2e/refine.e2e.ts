import { devices, expect, type Page, test } from "@playwright/test";
import { login, putPage, uniqueTitle } from "./helpers.ts";

const wsButton = (page: Page, path: string) => page.locator(`[data-ws="${path}"]`).getByRole("button", { name: `ワークスペース「${path}」`, exact: true });
const openFromPalette = async (page: Page, title: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".palette-input").fill(title);
  await page.locator(".palette [aria-selected=true], .palette .is-selected").filter({ hasText: title }).first().waitFor();
  await page.keyboard.press("Enter");
  await expect(page.locator(".title-input")).toHaveValue(title);
};

test("自動で開いたワークスペースは、ほかへ移ると閉じる。自分で開いた所は残り、題名は出だしを省く", async ({ page }) => {
  await login(page);
  const [auto, mine, last] = [uniqueTitle("自動"), uniqueTitle("自分"), uniqueTitle("最後")];
  await putPage(page.request, `${auto} 設計書`, "あ", auto);
  await putPage(page.request, `${mine} 手順`, "い", mine);
  await putPage(page.request, `${last} メモ`, "う", last);
  await wsButton(page, mine).click();
  await openFromPalette(page, `${auto} 設計書`);
  await expect(wsButton(page, auto)).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".ws-page-row.is-current .ws-page")).toHaveText("設計書");
  // 左メニューで押した時は、押した行が動かないように閉じない
  await page.locator(".sidebar").getByRole("link", { name: `${mine} 手順`, exact: true }).click();
  await expect(page.locator(".title-input")).toHaveValue(`${mine} 手順`);
  await expect(wsButton(page, auto)).toHaveAttribute("aria-expanded", "true");
  await openFromPalette(page, `${last} メモ`);
  await expect(wsButton(page, auto)).toHaveAttribute("aria-expanded", "false");
  await expect(wsButton(page, mine)).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(wsButton(page, last)).toHaveAttribute("aria-expanded", "true");
});

test("検索は同じくらい合うページを新しい順に出し、抜き書きに記号を出さない。ホームは続いた更新をまとめる", async ({ page }) => {
  await login(page);
  const ws = uniqueTitle("調査");
  const word = uniqueTitle("合言葉");
  for (const n of [1, 2, 3, 4]) await putPage(page.request, `${ws}-${n}`, `## 見出し\n- [ ] **${word}** を確かめる`, ws);
  await page.goto("/");
  const group = page.locator(".row-group", { hasText: `${ws} の4ページ` });
  await expect(group).toBeVisible();
  await group.click();
  await expect(page.locator(".row-children .row")).toHaveCount(4);
  await page.keyboard.press("Control+k");
  await page.locator(".palette-input").fill(word);
  await expect(page.locator(".pi-snippet")).toHaveCount(4);
  await expect(page.locator(".pi-snippet").first()).toHaveText(`見出し　${word} を確かめる`);
  expect((await page.locator(".palette").innerText()).match(new RegExp(`${ws}-\\d`, "g"))).toEqual([4, 3, 2, 1].map((n) => `${ws}-${n}`));
});

test.describe("スマホ", () => {
  const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
  test.use(phone);
  test("工数管理表のボタンは、ほかの操作を押すと全部出る。読む時は表の鉛筆を出さない", async ({ page }) => {
    await login(page);
    const id = await putPage(page.request, uniqueTitle("工数"), "説明\n\n| 作業 | 計画開始 | 計画終了 | 計画工数(人時) | 実績工数(人時) | 進捗 |\n|---|---|---|---|---|---|\n| 設計 | 2026-12-01 | 2026-12-10 | 10 | 5 | 50% |\n");
    await page.goto(`/p/${id}`);
    const record = page.getByRole("button", { name: "この時点を記録" });
    await expect(page.getByRole("button", { name: "自分の実績を入れる" })).toBeVisible();
    await expect(record).toBeHidden();
    await page.getByRole("button", { name: "ほかの操作", exact: true }).click();
    await expect(record).toBeVisible();
    const pencil = page.locator(".cm-th-edit").first();
    await expect(pencil).toHaveCSS("opacity", "0");
    await page.locator(".cm-line", { hasText: "説明" }).tap();
    await expect(pencil).toHaveCSS("opacity", "0.7");
  });
});
