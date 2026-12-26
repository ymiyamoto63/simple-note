import { expect, test, type Locator, type Page } from "@playwright/test";
import { createFromPalette, login, uniqueTitle, waitSaved } from "./helpers.ts";

// 左メニューのドラッグ。ページの移動と並べ替え

const rowOf = (page: Page, title: string) => page.locator(".ws-page-row", { hasText: title });
const wsOf = (page: Page, ws: string) => page.locator(`.ws-row[data-ws="${ws}"]`);
const titles = (page: Page, ws: string) => page.locator(".ws-node", { has: wsOf(page, ws) }).locator(".ws-page").allInnerTexts();

async function make(page: Page, ws: string, names: string[]) {
  for (const name of names) {
    await createFromPalette(page, name);
    await page.locator(".folder-input").fill(ws);
    await page.locator(".folder-input").press("Enter");
    await expect(page.locator(".folder-input")).toHaveValue(ws);
  }
  await waitSaved(page);
}

const grab = async (page: Page, title: string) => {
  await rowOf(page, title).locator(".ws-page").hover();
  await page.mouse.down();
  await page.mouse.move(600, 300, { steps: 4 });
  await expect(rowOf(page, title)).toHaveClass(/is-dragging/);
};
/** 行の上（ratio は上からの割合）へ動かす。同じ行の上でもう一度動いて初めて dragover が届く */
const over = async (page: Page, row: Locator, ratio = 0.5) => {
  const b = (await row.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + b.height * ratio, { steps: 4 });
  await page.mouse.move(b.x + 42, b.y + b.height * ratio);
};

test("ページをつかんで線の出た所へ落とすと並べ替わり、開き直しても残る", async ({ page }) => {
  await login(page);
  const ws = uniqueTitle("並び");
  const [a, b, c] = ["あ", "い", "う"].map((n) => uniqueTitle(n)) as [string, string, string];
  await make(page, ws, [a, b, c]);
  expect(await titles(page, ws)).toEqual([a, b, c]);

  await grab(page, c);
  await over(page, rowOf(page, a), 0.2);
  await expect(rowOf(page, a)).toHaveClass(/is-drop-before/);
  await page.mouse.up();
  await expect.poll(() => titles(page, ws)).toEqual([c, a, b]);
  await expect(page.locator(".is-dragging, .is-drop, .is-drop-before, .is-drop-after")).toHaveCount(0);

  await grab(page, c);
  await over(page, rowOf(page, a), 0.8);
  await expect(rowOf(page, a)).toHaveClass(/is-drop-after/);
  await page.mouse.up();
  await expect.poll(() => titles(page, ws)).toEqual([a, c, b]);
  await waitSaved(page);
  await page.reload();
  await expect.poll(() => titles(page, ws)).toEqual([a, c, b]);

  await wsOf(page, ws).hover();
  await wsOf(page, ws).getByRole("button", { name: /のメニュー/ }).click();
  await page.getByRole("menuitem", { name: "ページを名前の順に戻す" }).click();
  await expect.poll(() => titles(page, ws)).toEqual([a, b, c]);
});

test("閉じたワークスペースへもそのまま落とせ、上で止めると開いて中の位置を選べる", async ({ page }) => {
  await login(page);
  const [from, to] = [uniqueTitle("元"), uniqueTitle("先")];
  const [a, b, x, y] = ["あ", "い", "え", "お"].map((n) => uniqueTitle(n)) as [string, string, string, string];
  await make(page, to, [a, b]);
  await make(page, from, [x, y]);
  // 移し先は、元のページを開いた時に自動で閉じている
  await expect(rowOf(page, a)).toHaveCount(0);

  // やめると何も変わらない
  await grab(page, x);
  await page.mouse.up();
  await expect(page.locator(".is-dragging")).toHaveCount(0);
  expect(await titles(page, from)).toEqual([x, y]);

  // 行にそのまま落とす。移し先は勝手に開かない
  await grab(page, x);
  await over(page, wsOf(page, to));
  await expect(page.locator(".ws-node.is-drop")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText(`「${to}」に移しました`);
  await expect(rowOf(page, x)).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect.poll(() => titles(page, from)).toEqual([x, y]);

  // 上で止めると開き、中の好きな位置へ
  await grab(page, x);
  await over(page, wsOf(page, to));
  await expect(rowOf(page, b)).toBeVisible();
  await over(page, rowOf(page, b), 0.2);
  await page.mouse.up();
  await expect.poll(() => titles(page, to)).toEqual([a, x, b]);
});

test("ワークスペースも、名前の上下の端に落とすと並べ替わり、真ん中に落とすと中に入る", async ({ page }) => {
  await login(page);
  const top = uniqueTitle("段");
  const [a, b, c] = ["あ", "い", "う"].map((n) => `${top}/${n}`) as [string, string, string];
  await make(page, a, [uniqueTitle("一")]);
  await make(page, b, [uniqueTitle("二")]);
  await make(page, c, [uniqueTitle("三")]);
  const names = () => page.locator(`.ws-row[data-ws^="${top}/"]`).evaluateAll((els) => els.map((el) => el.getAttribute("data-ws")));
  const take = async (ws: string) => {
    await wsOf(page, ws).locator(".ws-name").hover();
    await page.mouse.down();
    await page.mouse.move(600, 300, { steps: 4 });
    await expect(wsOf(page, ws)).toHaveClass(/is-dragging/);
  };
  expect(await names()).toEqual([a, b, c]);

  await take(c);
  await over(page, wsOf(page, a), 0.15);
  await expect(page.locator(".is-drop-before")).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(names).toEqual([c, a, b]);

  // 開いたワークスペースの中身の上では、そのすぐ下に入る
  await wsOf(page, b).locator(".ws-select").click();
  await take(a);
  await over(page, page.locator(`.ws-node[data-node="${b}"] .ws-page-row`).first());
  await expect(page.locator(".is-drop-after")).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(names).toEqual([c, b, a]);
  await waitSaved(page);
  await page.reload();
  await expect.poll(names).toEqual([c, b, a]);

  await take(a);
  await over(page, wsOf(page, c));
  await expect(page.locator(".ws-node.is-drop")).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(names).toEqual([c, `${c}/あ`, b]);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect.poll(names).toEqual([c, b, a]);

  await wsOf(page, b).hover();
  await wsOf(page, b).getByRole("button", { name: /のメニュー/ }).click();
  await page.getByRole("menuitem", { name: "同じ段のワークスペースを名前の順に戻す" }).click();
  await expect.poll(names).toEqual([a, b, c]);
});
