import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

/** 【実験】Teams の控えと「話した場所」 */
const AT = new Date(2026, 11, 24, 15, 30).getTime();
const url = (thread: string, at: number) => `https://teams.microsoft.com/l/message/${thread}/${at}?context=%7B%22contextType%22%3A%22chat%22%7D`;
const body = (page: Page) =>
  page.evaluate<string>(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id))?.body)`);
const paste = (page: Page, text: string) =>
  page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`).then(() => page.keyboard.press("Control+v"));

test("Teams のリンクと本文を続けて貼ると控えになり、話した場所に集まる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  const ws = uniqueTitle("案件");
  await createFromPalette(page, uniqueTitle("控え"));
  await page.locator(".folder-input").first().fill(ws);
  await page.keyboard.press("Enter");
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");

  const meeting = url("19:meeting_abc@thread.v2", AT);
  await paste(page, meeting);
  await expect(editor(page).locator(".cm-link")).toHaveText(/^Teams 会議チャット \d{4}-\d\d-\d\d \d\d:\d\d$/);
  await page.keyboard.press("Control+z");
  await expect(editor(page).locator(".cm-link")).toHaveText(meeting);
  await page.keyboard.press("Control+y");
  await paste(page, "[15:30] 佐藤\n\n見積は明日送ります");
  // 続けて、リンクと本文を一度に貼る
  await paste(page, `了解です\n${url("19:a_b@unq.gbl.spaces", AT + 60_000)}`);
  await page.keyboard.insertText("おわり");
  await waitSaved(page);
  await expect.poll(() => body(page)).toMatch(/> \[Teams 会議チャット [^\]]+\]\([^)]+\)\n> 15:30 佐藤\n>\n> 見積は明日送ります\n\n> \[Teams 個別チャット [^\]]+\]\([^)]+\)\n> 了解です\n\nおわり$/);

  await page.locator(".talks summary").click();
  await expect(page.locator(".talks li")).toHaveCount(2);
  await expect(page.locator(".talk-where")).toHaveText(["個別チャット", "会議チャット"]);
  await expect(page.locator(".talk-text").last()).toHaveText("15:30 佐藤 見積は明日送ります");
});
