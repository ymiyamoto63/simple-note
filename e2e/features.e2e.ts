import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, signIn, uniqueTitle, waitSaved } from "./helpers.ts";

async function write(page: Page, title: string, body: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(body);
  await waitSaved(page);
  return new URL(page.url()).pathname;
}
const menu = async (page: Page, name: string | RegExp) => {
  await page.locator(".page-meta").getByTitle("メニュー").click();
  await page.locator(".menu").getByRole("button", { name }).click();
};
/** サーバーにある本文 */
const saved = async (page: Page, path: string) => {
  const { pages } = (await (await page.request.get("/api/pages")).json()) as { pages: { id: string; body: string }[] };
  return pages.find((p) => path.endsWith(p.id))?.body ?? "";
};

test("手順書を実行すると、写しにだけ名前と時刻が残り、やることに二重に出ない", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("リリース手順");
  const src = await write(page, title, "## 手順\n\n- [ ] 止める\n- [ ] 入れ替える\n\n終わり");
  await menu(page, "この手順を実行する");
  await expect(page.locator(".title-input")).toHaveValue(new RegExp(`^${title}（実行 `));
  await expect(page.locator(".cm-okf-type")).toHaveText("作業記録");
  const run = new URL(page.url()).pathname;
  await editor(page).locator(".cm-task").first().click();
  await expect(editor(page)).toContainText(/止める ✓ \S+ \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  await waitSaved(page);
  expect(await saved(page, src)).toContain("- [ ] 止める\n- [ ] 入れ替える");
  await page.goto("/tasks");
  await page.getByRole("button", { name: /^すべて/ }).click();
  await expect(page.locator("section", { hasText: title })).toHaveCount(1);
  // 一覧から付けても、外しても同じ
  const box = page.locator("section", { hasText: title }).getByRole("checkbox", { name: "入れ替える" });
  await box.click();
  await expect.poll(() => saved(page, run)).toMatch(/\[x\] 入れ替える ✓ /);
  await box.click();
  await expect.poll(() => saved(page, run)).toMatch(/\[ \] 入れ替える\n/);
});

test("決定事項と未決事項を集め、押すとその行を開く", async ({ page }) => {
  await login(page);
  const word = uniqueTitle("案");
  await write(page, uniqueTitle("定例"), `## 決定事項\n\n- ${word}にする\n\n## 未決事項\n\n- ${word}の日程\n\n## メモ\n\n- ${word}の雑談`);
  await page.locator(".sidebar").getByRole("link", { name: "決定事項" }).click();
  await page.getByLabel("絞り込み").fill(word);
  await expect(page.locator(".decisions .task-text")).toHaveText([`${word}にする`]);
  await page.getByRole("button", { name: /^未決/ }).click();
  await expect(page.locator(".decisions .task-text")).toHaveText([`${word}の日程`]);
  await page.locator(".decisions .task-text").click();
  await expect(page.locator(".cm-hit")).toContainText(`${word}の日程`);
});

test("用語集の言葉に、本文でも表でも意味が出る", async ({ page }) => {
  await login(page);
  const word = `QX${Date.now()}`;
  await write(page, uniqueTitle("") + "用語集", `| 用語 | 意味 |\n| --- | --- |\n| ${word} | 作業の一覧 |\n\n`);
  await expect(page.locator(".cm-term")).toHaveCount(0); // 用語集のページ自身には引かない
  await write(page, uniqueTitle("本文"), `${word}を作る。\`${word}\`は対象外\n\n| a | b |\n| --- | --- |\n| ${word} | 1 |\n\n終わり`);
  await expect(page.locator(".cm-line .cm-term")).toHaveCount(1);
  await expect(page.locator("td .cm-term")).toHaveText(word);
  for (const at of [".cm-line .cm-term", "td .cm-term"]) {
    await page.locator(".title-input").hover();
    await page.locator(at).hover();
    await expect(page.getByRole("tooltip")).toContainText("作業の一覧");
  }
});

test("発表は見出しごとに区切り、キーで進んで Esc で終わる", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("発表");
  await write(page, title, `はじめに\n\n## 一つ目\n\n- 項目\n\n## 二つ目\n\n${"長い行です。\n\n".repeat(30)}`);
  await menu(page, "発表する");
  const slides = page.getByRole("dialog", { name: "発表" });
  await expect(slides.locator("h1")).toHaveText(title);
  await page.keyboard.press("ArrowRight");
  await expect(slides.locator("h1")).toHaveText("一つ目");
  await expect(slides.locator("li")).toHaveText("項目");
  await page.keyboard.press("Space");
  await expect(slides).toContainText("3 / 3");
  await page.keyboard.press("c"); // 後ろの画面で新しいページを作らない
  await page.keyboard.press("Escape");
  await expect(slides).toHaveCount(0);
  await expect(page.locator(".title-input")).toHaveValue(title);
});

test("画像に書き込むと新しい画像に替わり、元の画像も消せる", async ({ page }) => {
  await login(page);
  const png = await page.evaluate<string>(`(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 200; const x = c.getContext("2d"); x.fillStyle = "#8ac"; x.fillRect(0, 0, 400, 200); x.fillText(String(Date.now() + Math.random()), 20, 20); return c.toDataURL("image/png").split(",")[1]; })()`);
  const res = await page.request.post("/api/files", { headers: { "x-filename": "a.png" }, data: Buffer.from(png, "base64") });
  const { url } = (await res.json()) as { url: string };
  const path = await write(page, uniqueTitle("画像"), `上\n\n![図](${url})\n\n下`);
  await page.locator(".cm-image img").click();
  await page.getByRole("button", { name: "画像に書き込む" }).click();
  const canvas = page.locator(".image-edit canvas");
  await expect(canvas).toHaveJSProperty("width", 400);
  const b = (await canvas.boundingBox())!;
  const drag = async (x1: number, y1: number, x2: number, y2: number) => {
    await page.mouse.move(b.x + x1, b.y + y1);
    await page.mouse.down();
    await page.mouse.move(b.x + x2, b.y + y2, { steps: 3 });
    await page.mouse.up();
  };
  await drag(20, 150, 120, 60);
  await page.getByRole("button", { name: "塗りつぶし" }).click();
  await drag(200, 40, 300, 120);
  await page.getByLabel(/元の画像をサーバーから完全に消す/).check();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".image-edit")).toHaveCount(0);
  await expect.poll(async () => (await page.request.get(url)).status()).toBe(404);
  await expect.poll(() => saved(page, path)).toMatch(/!\[図\]\(\/f\/[0-9a-f]{32}\.\w+\)/);
  await expect.poll(() => saved(page, path)).not.toContain(url);
  // 塗った所は黒く、ほかは元の色のまま
  const color = (x: number, y: number) => page.evaluate<number[]>(`(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 200; const g = c.getContext("2d"); g.drawImage(document.querySelector(".cm-image img"), 0, 0); return [...g.getImageData(${x}, ${y}, 1, 1).data]; })()`);
  await expect.poll(async () => (await color(250, 80))[0]).toBeLessThan(40);
  expect((await color(380, 180))[2]).toBeGreaterThan(150);
});

test("ほかのページの一部を差し込み、元を直すと変わる", async ({ page, request }) => {
  await login(page);
  const title = uniqueTitle("接続先");
  const src = await write(page, title, "## 本番\n\n- host-a\n\n## 検証\n\n- host-b");
  const path = await write(page, uniqueTitle("手順"), "上\n\n");
  await page.keyboard.type("/差し込み");
  await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("差し込み");
  await page.waitForTimeout(150); // 候補が出た直後の Enter は、改行として扱われる
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  await page.keyboard.insertText(`${title} 本番`);
  // 絞り込む前の一覧にも同じ候補があり、押す瞬間に一覧が描き直されるとクリックが消える。絞り終わるまで待つ
  const choices = page.locator(".cm-tooltip-autocomplete li");
  await expect(choices).toHaveText([`${title} › 本番`]);
  await choices.click();
  const embed = page.locator(".cm-embed");
  await expect(embed).toContainText("host-a");
  await expect(embed).not.toContainText("host-b");
  await expect.poll(() => saved(page, path)).toContain(`[差し込み：${title}](${src}#`);
  // ほかの人が元のページを直す
  const { pages } = (await (await page.request.get("/api/pages")).json()) as { pages: { id: string; title: string; body: string; etag: string }[] };
  const p = pages.find((x) => src.endsWith(x.id))!;
  await signIn(request, "直す人");
  await request.put(`/api/pages/${p.id}`, { data: { title: p.title, body: p.body.replace("host-a", "host-z"), baseEtag: p.etag } });
  await expect(embed).toContainText("host-z");
  await embed.locator(".embed-head").click();
  await expect(page.locator(".title-input")).toHaveValue(title);
});

test("期限をカレンダーで見て、その日の分を完了にできる", async ({ page }) => {
  await login(page);
  const d = new Date();
  const word = uniqueTitle("提出");
  const path = await write(page, uniqueTitle("期限"), `- [ ] ${word} 〆${d.getMonth() + 1}/${d.getDate()}\n\n終わり`);
  await page.goto("/tasks");
  await page.getByRole("button", { name: /^すべて/ }).click();
  await page.getByRole("button", { name: "カレンダー" }).click();
  await expect(page.locator(".calendar-day.is-today")).toHaveAttribute("aria-pressed", "true");
  await page.locator(".calendar section").getByRole("checkbox", { name: word }).click();
  await expect.poll(() => saved(page, path)).toContain("[x]");
  await page.getByRole("button", { name: "次の月" }).click();
  await expect(page.locator(".calendar-day.is-today:not(.is-out)")).toHaveCount(0);
});

test("見直す日を過ぎたページが並び、次の日を決めると外れる", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("規約");
  const path = await write(page, title, "---\ntype: 手順書\nstale_after: 2020-01-01\n---\n本文\n");
  await page.locator(".brand").click();
  await page.locator(".tasks-link", { hasText: "見直し" }).click();
  const row = page.locator("section.is-over .review-row", { hasText: title });
  await row.getByRole("combobox").selectOption("6");
  await expect(row).toHaveCount(0);
  await expect(page.locator(".review-row", { hasText: title })).toBeVisible();
  await expect.poll(() => saved(page, path)).not.toContain("2020-01-01");
});

test("読んだ確認を頼むと相手に届き、押すと頼んだ側の数が変わる", async ({ page, browser }) => {
  const me = uniqueTitle("依頼");
  const other = uniqueTitle("相手");
  await login(page, me);
  const title = uniqueTitle("お願い");
  await write(page, title, "読んでください");
  const ctx = await browser.newContext();
  const page2 = await ctx.newPage();
  await login(page2, other);
  await menu(page, "読んだ確認を頼む");
  await page.getByRole("button", { name: /すべて外す|すべて選ぶ/ }).waitFor();
  const none = page.getByRole("button", { name: "すべて外す" });
  if (await none.isVisible()) await none.click();
  await page.getByLabel("一覧にない人の名前").fill(other);
  await page.getByRole("button", { name: "足す" }).click();
  await page.getByRole("button", { name: "1人に頼む" }).click();
  await expect(page.locator(".read-bar")).toContainText("まだ 1人（0/1）");
  await page2.getByRole("button", { name: "お知らせ 1件" }).click();
  await page2.locator(".notice-item", { hasText: title }).click();
  await page2.getByRole("button", { name: "読みました" }).click();
  await expect(page.locator(".read-bar")).toContainText("全員が読みました（1/1）");
  await expect(page2.getByRole("button", { name: "お知らせ 0件" })).toBeVisible();
  await ctx.close();
});
