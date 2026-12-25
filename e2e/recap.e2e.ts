import { expect, test, type Page } from "@playwright/test";
import { login, uniqueTitle } from "./helpers.ts";

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
});

async function open(page: Page) {
  await page.keyboard.press("Control+k");
  await page.keyboard.insertText("Teamsの要約から");
  await page.getByText("Teamsの要約から議事録を作る").first().click();
  await expect(page.getByRole("textbox", { name: "Teams の要約" })).toBeFocused();
}
const saved = (page: Page) => page.evaluate<{ title: string; folder: string; body: string }>(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id)))`);

test("Teams の要約を貼ると、議事録のページになり、次の回は同じ場所に入る", async ({ page }) => {
  const name = uniqueTitle("開発定例");
  await open(page);
  const html = `<p>件名：会議の要約：${name}</p><p>日時：2026年12月11日 10:00 - 10:30</p><p><b>会議のメモ:</b></p><ul><li><b>凍結</b>：12/22</li></ul><p><b>フォローアップ タスク:</b></p><ul><li>下書きを作る（田中）</li></ul>`;
  await page.evaluate(`navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([${JSON.stringify(html)}], { type: "text/html" }), "text/plain": new Blob(["x"], { type: "text/plain" }) })])`);
  await page.keyboard.press("Control+v");
  await expect(page.getByLabel("会議名")).toHaveValue(name);
  await expect(page.getByLabel("日付")).toHaveValue("2026-12-11");
  await expect(page.getByText("宿題 1件")).toBeVisible();
  await page.getByLabel("置き場所").selectOption(`議事録/${name}`);
  await page.getByRole("button", { name: "議事録を作る" }).click();
  await expect.poll(() => saved(page)).toMatchObject({ title: `${name} 2026-12-11`, folder: `議事録/${name}` });
  const { body } = await saved(page);
  expect(body).toContain("## 要約\n\n- **凍結**：12/22\n\n## 宿題\n\n- [ ] 下書きを作る（田中）");

  await open(page);
  await page.keyboard.insertText("話したこと");
  await page.getByLabel("会議名").fill(name);
  await expect(page.getByLabel("置き場所")).toHaveValue(`議事録/${name}`);
  await expect(page.getByText("と同じ場所です")).toBeVisible();
  await page.getByLabel("日付").fill("2026-12-11");
  await expect(page.getByRole("alert")).toContainText("もうあります");
});

test("何件もまとめた答えを貼ると、選んだ会議だけが会議ごとのページになり、元に戻せる", async ({ page }) => {
  const [a, b] = [uniqueTitle("朝会"), uniqueTitle("設計レビュー")];
  const text = `まとめました。\n\n\`\`\`markdown\n# 会議：${a}\n日時：2026-12-24 10:00〜10:15\n\n## 要約\n- 進み具合\n\n## 宿題\n- 下書き @田中 〆12/25\n\n# 会議：${b}\n日時：2026-12-24 15:00〜16:00\n\n## 決定事項\n- 案Aにする\n\n# 会議：佐藤 1on1\n日時：2026-12-24 17:00〜17:30\n\n## 要約\n- 相談\n\`\`\``;
  const titles = () => page.evaluate<string[]>(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.map((p) => p.title))`);
  await open(page);
  await page.getByText("毎朝まとめて作る").click();
  await expect(page.getByRole("button", { name: "コピーして Copilot を開く" })).toBeVisible();
  await page.getByRole("textbox", { name: "Teams の要約" }).fill(text);
  await expect(page.getByText("会議が3件あります")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "佐藤 1on1" })).not.toBeChecked();
  await page.getByRole("button", { name: "2件の議事録を作る" }).click();
  await expect(page).toHaveURL(/\/w\//);
  await expect.poll(titles).toEqual(expect.arrayContaining([`${a} 2026-12-24`, `${b} 2026-12-24`]));
  expect(await titles()).not.toContain("佐藤 1on1 2026-12-24");

  await open(page);
  await page.getByRole("textbox", { name: "Teams の要約" }).fill(text);
  await expect(page.getByRole("button", { name: "もうあります（開く）" })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "0件の議事録を作る" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "佐藤 1on1" }).check();
  await page.getByRole("button", { name: "1件の議事録を作る" }).click();
  await expect.poll(titles).toContain("佐藤 1on1 2026-12-24");
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect.poll(titles).not.toContain("佐藤 1on1 2026-12-24");
});
