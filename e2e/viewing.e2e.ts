import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

test("ブラウザのタブにページ名が出る", async ({ page }) => {
  await login(page);
  await expect(page).toHaveTitle("サクノ");
  const title = uniqueTitle("タブ");
  await createFromPalette(page, title);
  await expect(page).toHaveTitle(`${title} - サクノ`);
  await page.locator('.side-tasks[href="/tasks"]').click();
  await expect(page).toHaveTitle("やること - サクノ");
});

test("画像はクリックで拡大し、編集はボタンから", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("画像"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  // 画面より大きい画像を貼る
  await page.evaluate(`(async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 1900, height: 500 });
    c.getContext("2d").fillRect(0, 0, 900, 200);
    const blob = await new Promise((r) => c.toBlob(r));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "図面.png", { type: "image/png" }));
    document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  })()`);
  await expect(page.locator(".cm-image.is-uploading")).toHaveCount(0);
  const img = page.locator(".cm-image img");
  await expect(img).toHaveAttribute("src", /^\/f\//);
  await img.click();
  const view = page.locator(".image-view");
  await expect(view).toBeVisible();
  await view.locator("img").click();
  await expect(view).toHaveClass(/is-actual/);
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  await expect(editor(page)).not.toContainText("![");
  await img.hover();
  await page.getByRole("button", { name: "編集", exact: true }).click();
  await expect(editor(page)).toContainText("![図面");
});

test("ページ内検索は書き方の違いを越えて見つけ、まとめて置き換えられる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("置換"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("サーバーの設定\nｻｰﾊﾞｰを再起動\nさーばー");
  await page.keyboard.press("Control+f");
  const find = page.getByRole("textbox", { name: "ページ内を検索" });
  await find.fill("サーバー");
  await expect(page.locator(".find-count")).toHaveText("3件");
  await find.press("Enter");
  await expect(page.locator(".find-count")).toHaveText("1 / 3件");
  await page.getByText("区別する").click();
  await expect(page.locator(".find-count")).toContainText("1件");
  await page.getByText("区別する").click();
  await page.getByRole("button", { name: "置換の欄を開く・閉じる" }).click();
  await page.getByRole("textbox", { name: "置き換える言葉" }).fill("$1本体");
  await page.getByRole("button", { name: "ページ内のすべてを置き換え" }).click();
  await expect(editor(page).locator(".cm-line").filter({ hasText: "$1本体" })).toHaveText(["$1本体の設定", "$1本体を再起動", "$1本体"]);
  await find.press("Escape");
  await expect(page.locator(".find-panel")).toHaveCount(0);
  // 選んだ言葉で開くと、その言葉が入る
  await editor(page).getByText("$1本体の設定").dblclick();
  const picked = (await page.evaluate("getSelection().toString()")) as string;
  await page.keyboard.press("Control+f");
  await expect(find).toHaveValue(picked);
});

test("印刷すると題名と本文だけになり、長いページも最後まで入る", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("印刷"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(`# 見出し\n\n${Array.from({ length: 200 }, (_, i) => `段落${i + 1}`).join("\n\n")}\n\n\`\`\`mermaid\nflowchart LR\n  A --> B\n\`\`\`\n\n最後の行`);
  await waitSaved(page);
  await page.evaluate(`window.print = () => { window.printed = document.querySelector(".cm-content").innerText; window.fill = getComputedStyle(document.querySelector(".cm-mermaid svg .node rect")).fill; }`);
  // 暗い配色で見ていても、図まで明るい配色で刷り、終わったら戻る
  await page.getByRole("button", { name: "ダークモードにする" }).click();
  await page.keyboard.press("Control+p");
  await expect.poll(() => page.evaluate("window.printed")).toContain("最後の行");
  const text = (await page.evaluate("window.printed")) as string;
  expect(text).toContain("段落1\n");
  expect(text).toContain("段落120\n");
  expect(await page.evaluate("window.fill")).toBe("rgb(255, 244, 227)");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ media: "print" });
  for (const cls of [".topbar", ".sidebar", ".page-meta"]) await expect(page.locator(cls)).toBeHidden();
  await expect(page.locator(".title-input")).toBeVisible();
});

test("期限を候補から入れると、やることが期限順に並ぶ", async ({ page }) => {
  const me = uniqueTitle("期限の人");
  await login(page, me);
  await createFromPalette(page, uniqueTitle("期限"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(`- [ ] 期限なし @${me}\n- [ ] 急ぎ @${me} `);
  await page.keyboard.insertText("〆");
  await page.locator(".cm-tooltip-autocomplete li").filter({ hasText: "今日" }).click();
  const past = new Date(Date.now() - 3 * 86400_000);
  await page.keyboard.insertText(`\n- [ ] 遅れ @${me} 〆${past.getMonth() + 1}/${past.getDate()}`);
  await expect(page.locator(".cm-due.is-over")).toHaveCount(1);
  await waitSaved(page);
  await page.locator(".brand").click();
  await expect(page.locator('.tasks-link[href="/tasks"]')).toContainText("期限切れ 1件");
  await page.locator('.tasks-link[href="/tasks"]').click();
  await expect(page.locator(".tasks h2").first()).toHaveText("期限切れ");
  await expect(page.locator(".task-text")).toHaveText([/^遅れ/, /^急ぎ/, /^期限なし/]);
  await expect(page.locator(".task-due:not(.is-none)")).toHaveText([/3日超過/, "今日"]);
});
