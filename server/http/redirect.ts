/**
 * http で来た画面の表示（アドレスバーから開いた時）だけを https へ移す。
 * API・アセット・sw.js などはそのまま答える。古い画面（Service Worker のキャッシュ）が
 * 送り残しを http のまま保存し、新しい画面に更新されてから自分で https へ移れるようにするため
 */
export function httpsRedirect(req: Request, httpsPort: number): Response | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const url = new URL(req.url);
  if (url.pathname === "/ca.crt" || url.pathname.startsWith("/api/") || url.pathname.startsWith("/f/") || url.pathname.startsWith("/assets/")) return null;
  const mode = req.headers.get("sec-fetch-mode");
  const navigate = mode ? mode === "navigate" : (req.headers.get("accept") ?? "").includes("text/html");
  if (!navigate) return null;
  const host = (req.headers.get("host") ?? url.host).replace(/:\d+$/, "");
  return new Response(null, { status: 308, headers: { location: `https://${host}${httpsPort === 443 ? "" : `:${httpsPort}`}${url.pathname}${url.search}` } });
}
