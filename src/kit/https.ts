/**
 * http で開いた画面を、同じサーバーの https へ移す。
 * Service Worker がキャッシュした画面はサーバー側の転送を通らないので、更新された画面がここで自分で移る。
 * 移ると保存先（IndexedDB）がオリジンごとに分かれるため、送り残し（outbox）が空になってから移る。
 * https 側の証明書がまだ信頼されていない（ローカル CA 未導入）なら、警告画面に飛ばさず http のまま使い続ける
 */
export async function moveToHttps(name: string, busy: () => boolean, loc: Location = location) {
  if (loc.protocol !== "http:" || isLocal(loc.hostname)) return;
  let port: number | null = null;
  try {
    port = ((await (await fetch("/api/health", { cache: "no-store" })).json()) as { https?: number | null }).https ?? null;
  } catch {
    return;
  }
  if (!port) return;
  const target = httpsUrl(loc, port);
  try {
    const res = await fetch(new URL("/api/health", target), { cache: "no-store" });
    if (!res.ok) return;
  } catch {
    console.info(`https（${target}）につながりません。証明書（/ca.crt）を入れると自動で https に移ります`);
    return;
  }
  // 起動直後なら即移る。書き始めていたら、送り終えて画面から離れた（タブを切り替えた）時に移る
  const start = Date.now();
  while (busy() || (Date.now() - start > 5000 && document.visibilityState !== "hidden")) {
    await new Promise((r) => setTimeout(r, 1000));
  }
  const url = new URL(target);
  if (name) url.searchParams.set(NAME_PARAM, name); // 名前は localStorage（オリジンごと）なので持っていく
  loc.replace(url.href);
}

export const NAME_PARAM = "from-http-name";

/** localhost は http でも安全な接続として扱われるので移らない */
export const isLocal = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h.endsWith(".localhost");

export const httpsUrl = (loc: Pick<Location, "hostname" | "pathname" | "search" | "hash">, port: number) =>
  `https://${loc.hostname}${port === 443 ? "" : `:${port}`}${loc.pathname}${loc.search}${loc.hash}`;
