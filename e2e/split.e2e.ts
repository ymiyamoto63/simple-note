import { expect, type Page, test } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

const raw = (page: Page) => page.locator(".raw-host .cm-content");
const toggle = (page: Page) => page.locator(".split-toggle");
/** 本文を書いてから、左右に並べる */
async function open(page: Page, label: string, body: string) {
  await login(page);
  await createFromPalette(page, uniqueTitle(label));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.evaluate(`(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", ${JSON.stringify(body)});
    document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  })()`);
  await toggle(page).click();
  await expect(raw(page)).toBeVisible();
}

test("左に記号のままの Markdown、右に整えた表示が並び、どちらに書いても合う", async ({ page }) => {
  await open(page, "左右", "## 見出し\n\n**太字** の文\n\n| 列A | 列B |\n| --- | --- |\n| 1 | 2 |\n\n- [ ] 作業");
  await expect(raw(page)).toContainText("## 見出し");
  await expect(raw(page)).toContainText("**太字** の文");
  await expect(raw(page)).toContainText("| 1 | 2 |");
  await expect(editor(page)).not.toContainText("##");
  await expect(editor(page)).not.toContainText("**");
  await expect(editor(page).locator(".cm-table")).toBeVisible();
  const [l, r] = [await page.locator(".raw-host").boundingBox(), await editor(page).boundingBox()];
  expect(l!.x + l!.width).toBeLessThan(r!.x);

  // 右でチェックすると左が変わる
  await editor(page).locator(".cm-task").click();
  await expect(raw(page)).toContainText("- [x] 作業");
  // 左の表の中に書いても、右は表のまま
  await raw(page).getByText("| 1 | 2 |").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("| 7 | 8 |");
  await expect(editor(page).locator(".cm-table")).toContainText("8");
  // 左での取り消しは、右と同じ記録を使う
  await page.keyboard.press("Control+z");
  await expect(raw(page)).not.toContainText("| 7 | 8 |");
  await expect(editor(page).locator(".cm-table")).not.toContainText("8");
  await page.keyboard.press("Control+y");
  await expect(editor(page).locator(".cm-table")).toContainText("8");

  await waitSaved(page);
  await page.reload();
  await expect(raw(page)).toContainText("| 7 | 8 |");
  await toggle(page).click();
  await expect(raw(page)).toHaveCount(0);
  await expect(editor(page).locator(".cm-table")).toContainText("8");
});

test("左での / の候補は、左にだけ出る", async ({ page }) => {
  await open(page, "左右候補", "最初の行\n");
  await raw(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/");
  await expect(page.locator(".raw-host .cm-tooltip-autocomplete")).toBeVisible();
  await expect(page.locator(".editor-host .cm-tooltip-autocomplete")).toHaveCount(0);
});

test("左右のどちらをスクロールしても、同じ所が並ぶ", async ({ page }) => {
  await open(page, "左右スクロール", Array.from({ length: 60 }, (_, i) => `## 章${i + 1}\n\n${"長い文章です。".repeat(20)}\n`).join("\n"));
  /** 枠の上端より下で最初に見える章 */
  const first = (host: string) =>
    page.evaluate<number>(`(() => {
      const top = document.querySelector(".raw-host").getBoundingClientRect().top;
      const at = [...document.querySelectorAll("${host} .cm-line")].find((e) => /章\\d/.test(e.textContent) && e.getBoundingClientRect().bottom > top);
      return Number(/\\d+/.exec(at?.textContent ?? "")?.[0] ?? 0);
    })()`);
  const same = async (min: number, max: number) => {
    await expect(async () => {
      const [l, r] = [await first(".raw-host"), await first(".editor-host")];
      expect(l).toBeGreaterThanOrEqual(min);
      expect(l).toBeLessThanOrEqual(max);
      expect(Math.abs(l - r)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 5000 });
  };
  await editor(page).hover({ position: { x: 100, y: 60 } });
  await page.mouse.wheel(0, -100000);
  await same(1, 1);
  await page.mouse.wheel(0, 3000);
  await same(5, 60);
  const box = (await page.locator(".raw-host").boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 200);
  await page.mouse.wheel(0, 2500);
  await same(12, 60);
  await page.mouse.wheel(0, -100000);
  await same(1, 1);
});

test("狭い画面では並べず、ボタンも出さない", async ({ page }) => {
  await open(page, "左右狭い", "本文");
  await page.setViewportSize({ width: 800, height: 700 });
  await expect(raw(page)).toHaveCount(0);
  await expect(toggle(page)).toHaveCount(0);
  await expect(editor(page)).toContainText("本文");
});
