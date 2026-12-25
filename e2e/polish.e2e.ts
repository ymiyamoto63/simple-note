import { devices, expect, test } from "@playwright/test";
import { chooseAction, createFromPalette, editor, login, putPage, savedPage, uniqueTitle, waitSaved } from "./helpers.ts";

// 機能が増えて見つけにくくなった所の見直し

test("左メニューから実績の入力を開け、使い方・ゴミ箱は一覧が長くても見えている", async ({ page }) => {
  await login(page);
  const ws = uniqueTitle("長い");
  const ids = [];
  for (let i = 0; i < 40; i++) ids.push(await putPage(page.request, `長い一覧 ${i}`, "本文", ws));
  await page.goto(`/p/${ids[0]}`);
  await expect(page.locator(".ws-page-row.is-current")).toBeVisible();
  await expect(page.locator(".side-foot").getByRole("link", { name: "ゴミ箱" })).toBeInViewport({ ratio: 1 });
  await page.locator(".sidebar").getByRole("link", { name: "実績の入力" }).click();
  await expect(page.getByRole("heading", { name: "実績の入力" })).toBeVisible();
});

test("… には、そのページに合う操作だけが先に出る", async ({ page }) => {
  await login(page);
  const id = await putPage(page.request, uniqueTitle("受注API 設計書"), "## 概要\n- [ ] 確かめる\n");
  await page.goto(`/p/${id}`);
  const menu = page.locator(".page-menu");
  await page.locator(".page-meta").getByTitle("メニュー", { exact: true }).click();
  await expect(menu.getByRole("button", { name: "設計書をレビューする" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "議事録を仕上げる" })).toHaveCount(0);
  await menu.getByRole("button", { name: "ほかの操作…" }).click();
  await expect(menu.getByRole("button", { name: "議事録を仕上げる" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "この手順を実行する" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "戻る" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("button", { name: "リンクをコピー" })).toBeFocused();
});

test("… からの削除も、確認でやめられる", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("消さない");
  const id = await putPage(page.request, title, "本文");
  await page.goto(`/p/${id}`);
  await page.locator(".page-meta").getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "ゴミ箱へ移動" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText(`「${title}」を削除しますか？`);
  await ask.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.locator(".title-input")).toHaveValue(title);
  expect(await savedPage(page.request, id)).toBeTruthy();
});

test("空のページから、定例会のテンプレートを1回で入れられる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("週の会"));
  await page.locator(".templates").getByRole("button", { name: "定例会" }).click();
  await expect(editor(page)).toContainText("議題");
  await expect(page.locator(".templates")).toHaveCount(0);
});

test("見直す日を選ぶと「見直し」に並び、なくすと本文が元に戻る", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("規約");
  const id = await putPage(page.request, title, "はじめの文");
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toContainText("はじめの文");
  await chooseAction(page, "見直す日を決める");
  await page.getByRole("group", { name: "見直す日" }).getByLabel("日付で選ぶ").fill("2099-04-01");
  await expect(page.locator(".cm-okf")).toContainText("見直し 2099/4/1");
  await expect.poll(async () => (await savedPage(page.request, id))?.body).toBe("---\nstale_after: 2099-04-01\n---\nはじめの文");
  await chooseAction(page, "見直す日を変える");
  await page.getByRole("button", { name: "なくす" }).click();
  await expect.poll(async () => (await savedPage(page.request, id))?.body).toBe("はじめの文");
});

test("ノートブックを見ている間は、やることと決定事項がその中だけになり、全部にも戻せる", async ({ page }) => {
  await login(page, uniqueTitle("担当"));
  const [book, a, b] = [uniqueTitle("A社"), uniqueTitle("中の件"), uniqueTitle("外の件")];
  const body = (word: string) => `## 決定事項\n- ${word}を進める\n\n## 宿題\n- [ ] ${word}を直す\n`;
  await putPage(page.request, uniqueTitle("中"), body(a), `${book}/会議`);
  await putPage(page.request, uniqueTitle("外"), body(b), uniqueTitle("別の案件"));
  await page.goto("/");
  await page.locator(`.ws-row[data-ws="${book}"]`).hover();
  await page.getByRole("button", { name: `ワークスペース「${book}」のメニュー` }).click();
  await page.getByRole("menuitem", { name: "ノートブックにする" }).click();
  await page.getByRole("button", { name: /ノートブックを切り替える/ }).click();
  await page.getByRole("menuitemradio", { name: book }).click();
  for (const name of ["やること", "決定事項"]) {
    await page.locator(".sidebar").getByRole("link", { name }).click();
    const list = page.locator(".home.tasks");
    await expect(list).toContainText(a);
    await expect(list).not.toContainText(b);
    await list.getByRole("button", { name: "全部の場所" }).click();
    await expect(list).toContainText(b);
  }
  // 中を見ている時に外のページへ足しても、足した物が見えている
  await page.locator(".sidebar").getByRole("link", { name: "やること" }).click();
  const added = uniqueTitle("足した");
  await page.getByLabel("足すやること").fill(added);
  await page.keyboard.press("Enter");
  await expect(page.locator(".task", { hasText: added })).toBeVisible();
  await waitSaved(page);
});

test.describe("スマホ", () => {
  const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
  test.use(phone);
  test("まとめをページの上から開け、題名は1行に収まる。左メニューは指で押せる大きさ", async ({ page }) => {
    await login(page);
    const ws = `受発注システム${Math.random().toString(36).slice(2, 5)}`;
    const id = await putPage(page.request, uniqueTitle("設計"), "本文", ws);
    await page.goto(`/p/${id}`);
    const summary = page.getByRole("button", { name: "まとめ", exact: true });
    const [name, button] = [await page.locator(".folder-input").boundingBox(), await summary.boundingBox()];
    expect((name?.x ?? 0) + (name?.width ?? 0)).toBeLessThanOrEqual(button?.x ?? 0);
    await summary.click();
    const h1 = page.getByRole("heading", { name: ws });
    await expect(h1).toBeVisible();
    expect((await h1.boundingBox())?.height).toBeLessThan(50);
    await expect(page.locator(".search-short")).toBeVisible();
    await page.getByRole("button", { name: "ワークスペースを開く・閉じる" }).click();
    for (const name of ["実績の入力", "使い方", "ゴミ箱"]) expect((await page.locator(".sidebar").getByRole("link", { name }).boundingBox())?.height).toBeGreaterThanOrEqual(40);
  });
});
