import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { putPage, signIn } from "./helpers.ts";

// 一番の売りの速さが落ちたら気付けるように、ページの多い状態で測る。
// ほかのテストと取り合わないよう、専用のサーバーで、全部のテストの後に1つだけ動かす（playwright.config.ts の speed）。
// 上限は、CI の機械の遅さとばらつきを見込んで、手元の値よりかなり緩くしてある。超えたら、上限を上げる前に原因を見る
const PAGES = 2000;
const LIMIT = { start: 1500, open: 250, search: 350 };
const PORT = 8792;
const URL = `http://127.0.0.1:${PORT}`;
const FILLER = "- 旧データの移行と、性能の目標を確かめた。担当は佐藤さん。\n".repeat(30);

let server: ChildProcess | undefined;
const dir = mkdtempSync(join(tmpdir(), "light-notes-speed-"));
test.use({ baseURL: URL });

test.beforeAll(async () => {
  const env = { ...process.env, HTTPS: "0", PORT: String(PORT), DATA_DIR: join(dir, "data"), BACKUP_KEEP_DAYS: "0", STATIC_DIR: join(import.meta.dirname, "..", "dist") };
  server = spawn(process.execPath, [join(import.meta.dirname, "..", "server", "main.ts")], { env, stdio: "ignore" });
  await expect.poll(() => fetch(`${URL}/api/health`).then((r) => r.ok, () => false)).toBe(true);
});
test.afterAll(async () => {
  if (server) {
    const gone = new Promise((ok) => server?.once("exit", ok));
    server.kill();
    await gone;
  }
  rmSync(dir, { recursive: true, force: true });
});

/** たまたま遅い回に振り回されないよう、5回の真ん中を見る */
async function median(run: () => Promise<number>) {
  const ms: number[] = [];
  for (let i = 0; i < 5; i++) ms.push(await run());
  return ms.sort((a, b) => a - b)[2] ?? Infinity;
}

/** 画面の中で action をしてから、done が真になって描かれるまでの時間 */
const until = (page: Page, action: string, done: string) =>
  page.evaluate<number>(`new Promise((ok) => {
    const from = performance.now();
    ${action};
    const look = () => (${done}) ? ok(performance.now() - from) : requestAnimationFrame(look);
    look();
  })`);

test(`${PAGES}ページあっても、起動・ページの切り替え・検索が速い`, async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page.request, "速さ");
  const [a, b] = [await putPage(page.request, "行き来するページ甲", `# 甲の見出し\n${FILLER}`, "速さ"), await putPage(page.request, "行き来するページ乙", `# 乙の見出し\n${FILLER}`, "速さ")];
  for (let i = 0; i < PAGES; i += 50) await Promise.all(Array.from({ length: 50 }, (_, k) => putPage(page.request, `資料${i + k}`, `${FILLER}合言葉${i + k}番`, `置き場${(i + k) % 40}`)));

  await page.goto(`/p/${a}`);
  await expect(page.locator(".cm-h1")).toHaveText("甲の見出し");
  // 全ページが手元に控えられてから測る
  await expect(page.locator(`[data-ws="置き場39"] .ws-count`)).toHaveText(String(PAGES / 40));

  const start = await median(async () => {
    await page.reload();
    await page.locator(".cm-h1").waitFor();
    return page.evaluate<number>("performance.now()");
  });

  const names = { [a]: "甲", [b]: "乙" };
  let now = a;
  const open = await median(() => {
    now = now === a ? b : a;
    return until(page, `document.querySelector('.ws-page[href="/p/${now}"]').click()`, `document.querySelector(".cm-h1")?.textContent === "${names[now]}の見出し"`);
  });

  await page.keyboard.press("Control+k");
  const input = page.locator(".palette-input");
  await expect(input).toBeVisible();
  let n = 1000;
  const search = await median(() => {
    n += 101;
    const word = `合言葉${n}番`;
    return until(page, `{ const e = document.querySelector(".palette-input"); e.value = "${word}"; e.dispatchEvent(new Event("input", { bubbles: true })); }`, `[...document.querySelectorAll(".pi-snippet mark")].some((m) => m.textContent === "${word}")`);
  });

  const got = { start: Math.round(start), open: Math.round(open), search: Math.round(search) };
  console.log(`速さ（ミリ秒）: 起動 ${got.start} / ページの切り替え ${got.open} / 検索 ${got.search}`);
  expect.soft(got.start, "起動").toBeLessThan(LIMIT.start);
  expect.soft(got.open, "ページの切り替え").toBeLessThan(LIMIT.open);
  expect.soft(got.search, "検索").toBeLessThan(LIMIT.search);
});
