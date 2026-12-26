import { expect, test, type Page } from "@playwright/test";
import { editor, login, putPage, savedPage, uniqueTitle, waitSaved } from "./helpers.ts";

// ページ内検索と表・別のタブ・節の移動・目次・見出しの折りたたみ・セルの範囲・リンクを直す小窓・再読み込み後の取り消し

const body = (page: Page, id: string) => expect.poll(async () => (await savedPage(page.request, id))?.body);
const line = (page: Page, text: string) => editor(page).locator(".cm-line", { hasText: text }).first();
const cell = (page: Page, r: number, c: number) => page.locator(`.cm-table [data-r="${r}"][data-c="${c}"]`);
const toc = (page: Page) => page.getByRole("navigation", { name: "目次" });
async function open(page: Page, label: string, content: string) {
  const id = await putPage(page.request, uniqueTitle(label), content);
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toBeVisible();
  return id;
}
/** 重ねた色（CSS Custom Highlight）の付いた文字 */
const painted = (page: Page, name: string) => page.evaluate(`[...(CSS.highlights.get(${JSON.stringify(name)}) ?? [])].map(String)`);

const TABLE = "| 品 | 数 | 担当 |\n| --- | --- | --- |\n| りんご | 1 | 佐藤 |\n| みかん | 2 | 鈴木 |\n| ぶどう | 3 | 佐藤 |";

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
});

test("ページ内検索は、表の中も表のまま色を付けて進む。閉じると、そのセルを書ける", async ({ page }) => {
  await open(page, "表の検索", `佐藤さん\n\n${TABLE}\n\n<details><summary>控え</summary>\n\n中の佐藤\n\n</details>\n\n終わり`);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("佐藤");
  await expect(page.locator(".find-count")).toHaveText("4件");
  await expect.poll(() => painted(page, "find")).toEqual(["佐藤", "佐藤"]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.locator(".find-count")).toHaveText("2 / 4件");
  await expect(cell(page, 1, 2)).toHaveClass(/is-found/);
  await expect.poll(() => painted(page, "find-now")).toEqual(["佐藤"]);
  await expect(page.locator(".cm-table")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(cell(page, 3, 2)).toHaveClass(/is-found/);
  // 閉じたトグルの中は、開いて見せる
  await page.keyboard.press("Enter");
  await expect(line(page, "中の佐藤")).toBeVisible();
  await page.keyboard.press("Shift+Enter");
  await expect(cell(page, 3, 2)).toHaveClass(/is-found/);
  await page.keyboard.press("Escape");
  await expect(cell(page, 3, 2).locator("textarea")).toBeFocused();
  await expect(page.locator(".is-found")).toHaveCount(0);
  await expect.poll(() => painted(page, "find")).toEqual([]);
});

test("表の中の言葉を、表のまま置き換える", async ({ page }) => {
  const id = await open(page, "表の置換", `前\n\n${TABLE}\n\n後`);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("佐藤");
  await page.getByRole("button", { name: "置換の欄を開く・閉じる" }).click();
  await page.keyboard.type("高橋");
  await page.keyboard.press("Enter");
  await expect(cell(page, 1, 2)).toHaveClass(/is-found/);
  await page.keyboard.press("Enter");
  await expect(cell(page, 1, 2)).toHaveText("高橋");
  await expect(cell(page, 3, 2)).toHaveClass(/is-found/);
  await body(page, id).toContain("| りんご | 1 | 高橋 |\n| みかん | 2 | 鈴木 |\n| ぶどう | 3 | 佐藤 |");
});

test("ページへのリンクは、Ctrl+クリックと中クリックで新しいタブに開く", async ({ page, context }) => {
  const to = await putPage(page.request, uniqueTitle("行き先"), "行き先の本文");
  const id = await open(page, "別のタブ", `前\n\n[行き先](/p/${to})\n\n後`);
  for (const how of [{ modifiers: ["Control" as const] }, { button: "middle" as const }]) {
    const opened = context.waitForEvent("page");
    await page.locator(".cm-link").click(how);
    const tab = await opened;
    await expect(tab).toHaveURL(new RegExp(`/p/${to}$`));
    await tab.close();
    expect(page.url()).toContain(id);
  }
  // 本文の外のリンク（行き先のページの「このページへのリンク」）も同じ
  await page.locator(".cm-link").click();
  await expect(page).toHaveURL(new RegExp(to));
  const opened = context.waitForEvent("page");
  await page.locator(".backlink").first().click({ modifiers: ["Control"] });
  await expect(await opened).toHaveURL(new RegExp(id));
  await expect(page).toHaveURL(new RegExp(to));
});

test("見出しは Alt+↑↓ と目次のドラッグで、中身ごと動く", async ({ page }) => {
  const id = await open(page, "節", "# 一\n\nあ\n\n## 一の子\n\nい\n\n# 二\n\nう\n\n# 三\n\nえ");
  await line(page, "二").click();
  await page.keyboard.press("Alt+ArrowUp");
  await body(page, id).toBe("# 二\n\nう\n\n# 一\n\nあ\n\n## 一の子\n\nい\n\n# 三\n\nえ");
  await page.keyboard.type("！"); // カーソルは見出しに付いていく
  await body(page, id).toContain("！");
  expect((await savedPage(page.request, id))?.body.split("\n")[0]).toContain("！");
  await page.keyboard.press("Backspace");
  await toc(page).getByRole("link", { name: "一", exact: true }).dragTo(toc(page).getByRole("link", { name: "三", exact: true }), { targetPosition: { x: 20, y: 26 } });
  await body(page, id).toBe("# 二\n\nう\n\n# 三\n\nえ\n\n# 一\n\nあ\n\n## 一の子\n\nい");
  await page.getByRole("button", { name: "元に戻す" }).click();
  await body(page, id).toBe("# 二\n\nう\n\n# 一\n\nあ\n\n## 一の子\n\nい\n\n# 三\n\nえ");
});

test("目次は、今読んでいる所に印が付く", async ({ page }) => {
  await open(page, "目次", Array.from({ length: 8 }, (_, i) => `## 節${i}\n\n${"文\n\n".repeat(15)}`).join("\n"));
  const here = toc(page).locator("[aria-current]");
  await expect(here).toHaveCount(0);
  await toc(page).getByRole("link", { name: "節3" }).click();
  await expect(here).toHaveText("節3");
  await page.mouse.move(500, 400);
  await page.mouse.wheel(0, -400);
  await expect(here).toHaveText("節2");
  await page.evaluate("scrollTo(0, document.documentElement.scrollHeight)");
  await expect(here).toHaveText("節7");
});

test("畳んだ見出しは、開き直しても畳んだまま。目次から行くと開く", async ({ page }) => {
  const id = await open(page, "折りたたみ", "# 一\n\nあの文\n\n## 子\n\nいの文\n\n# 二\n\nうの文");
  await line(page, "一").hover();
  await page.locator(".cm-fold-marker").filter({ visible: true }).first().click();
  await expect(line(page, "あの文")).toHaveCount(0);
  await page.waitForTimeout(400); // 手元の控えは、少しまとめて書かれる
  await page.reload();
  await expect(line(page, "うの文")).toBeVisible();
  await expect(page.locator(".cm-foldPlaceholder")).toHaveCount(1);
  await expect(line(page, "あの文")).toHaveCount(0);
  // 畳んだまま動かしても、畳んだまま
  await line(page, "二").click();
  await page.keyboard.press("Alt+ArrowUp");
  await body(page, id).toMatch(/^# 二\n\nうの文\n\n# 一/);
  await expect(page.locator(".cm-foldPlaceholder")).toHaveCount(1);
  await toc(page).getByRole("link", { name: "子" }).click();
  await expect(line(page, "いの文")).toBeVisible();
});

test("表の行と列を動かせる", async ({ page }) => {
  const id = await open(page, "表の移動", `前\n\n${TABLE}\n\n後`);
  await cell(page, 1, 0).click();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(cell(page, 2, 0).locator("textarea")).toHaveValue("りんご");
  await page.getByRole("button", { name: "列→" }).click();
  await expect(cell(page, 2, 1).locator("textarea")).toHaveValue("りんご");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await savedPage(page.request, id))?.body.replace(/ +/g, " ").replace(/-+/g, "---")).toContain("| 数 | 品 | 担当 |\n| --- | --- | --- |\n| 2 | みかん | 鈴木 |\n| 1 | りんご | 佐藤 |\n| 3 | ぶどう | 佐藤 |");
});

test("セルをドラッグで選んで、コピー・貼り付け・消去ができる", async ({ page }) => {
  const id = await open(page, "セルの範囲", `前\n\n${TABLE}\n\n後`);
  await cell(page, 1, 0).hover();
  await page.mouse.down();
  await cell(page, 2, 1).hover();
  await page.mouse.up();
  await expect(page.locator(".is-picked")).toHaveCount(4);
  await page.keyboard.press("Control+c");
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe("りんご\t1\nみかん\t2");
  await page.keyboard.press("Delete");
  await expect(cell(page, 1, 0)).toHaveText("");
  await expect(page.locator(".is-picked")).toHaveCount(4);
  await page.keyboard.press("Control+z");
  await expect(cell(page, 1, 0)).toHaveText("りんご");
  // Shift+クリックで選んで、1列だけを貼る
  await cell(page, 1, 2).click();
  await cell(page, 3, 2).click({ modifiers: ["Shift"] });
  await expect(page.locator(".is-picked")).toHaveCount(3);
  await page.keyboard.press("Control+c");
  await cell(page, 1, 0).click();
  await page.keyboard.press("Control+v");
  await expect(cell(page, 3, 0)).toHaveText("佐藤");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await savedPage(page.request, id))?.body.replace(/ +/g, " ")).toContain("| 佐藤 | 1 | 佐藤 |\n| 鈴木 | 2 | 鈴木 |\n| 佐藤 | 3 | 佐藤 |");
  // 選んでいる所に打つと、始まりのセルが置き換わる
  await cell(page, 1, 1).click();
  await cell(page, 2, 1).click({ modifiers: ["Shift"] });
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
  await expect(cell(page, 1, 1)).toHaveText("9");
});

test("リンクは、出てくる小窓から直す・外すができる", async ({ page }) => {
  const title = uniqueTitle("次の行き先");
  const to = await putPage(page.request, title, "中身");
  const id = await open(page, "リンク", "前\n\n[資料](https://example.com/a) を見る\n\n後");
  const link = page.locator(".cm-link").first();
  await link.hover();
  const pop = page.locator(".link-preview");
  await expect(pop).toContainText("https://example.com/a");
  await pop.getByRole("button", { name: "直す" }).click();
  const form = page.getByRole("dialog", { name: "リンクを直す" });
  await form.getByLabel("表示名").fill("新しい資料");
  await form.getByLabel("行き先").fill("https://example.com/b(1)");
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await body(page, id).toBe("前\n\n[新しい資料](https://example.com/b%281%29) を見る\n\n後");
  // カーソルがリンクの中なら、リンクのキーで開く。行き先はページの名前でも選べる
  await line(page, "を見る").click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+Alt+9");
  await form.getByLabel("行き先").fill(title);
  await form.getByRole("button", { name: title }).click();
  await form.getByRole("button", { name: "保存" }).click();
  await body(page, id).toBe(`前\n\n[新しい資料](/p/${to}) を見る\n\n後`);
  await line(page, "後").click();
  await link.hover();
  await pop.getByRole("button", { name: "リンクを外す" }).click();
  await body(page, id).toBe("前\n\n新しい資料 を見る\n\n後");
});

test("再読み込みしても、Ctrl+Z で前の編集を戻せる", async ({ page }) => {
  const id = await open(page, "取り消し", "元の文");
  await line(page, "元の文").click();
  await page.keyboard.press("End");
  await page.keyboard.type("に追加");
  await body(page, id).toBe("元の文に追加");
  await waitSaved(page);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(line(page, "元の文に追加")).toBeVisible();
  await page.keyboard.press("Control+z");
  await body(page, id).toBe("元の文");
  await page.keyboard.press("Control+y");
  await body(page, id).toBe("元の文に追加");
  // 本文が入っているので、ログアウトしたら残さない
  await waitSaved(page);
  await page.reload();
  await expect(line(page, "元の文に追加")).toBeVisible();
  await page.locator(".account-btn").click();
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page.locator(".account-btn")).toHaveCount(0);
  expect(await page.evaluate("JSON.stringify(sessionStorage)")).not.toContain("元の文");
});
