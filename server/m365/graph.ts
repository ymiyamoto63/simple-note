/**
 * Microsoft Graph をサーバーの「アプリの資格情報」1つで呼ぶ（利用者のログインは不要）。
 * サーバーから外向き（graph.microsoft.com / login.microsoftonline.com）に出られれば動く。外からの受信は要らない。
 */
export type GraphConfig = { tenantId: string; clientId: string; clientSecret: string };

export const GRAPH = "https://graph.microsoft.com";

export class GraphError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function graphClient(cfg: GraphConfig, fetchImpl: typeof fetch = fetch) {
  let cached: { value: string; exp: number } | null = null;

  async function token() {
    if (cached && cached.exp > Date.now() + 60_000) return cached.value;
    const res = await fetchImpl(`https://login.microsoftonline.com/${cfg.tenantId}/oauth2/v2.0/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: cfg.clientId, client_secret: cfg.clientSecret, scope: `${GRAPH}/.default` }),
    });
    if (!res.ok) throw new GraphError(res.status, `token ${res.status} ${await res.text()}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    cached = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  /** 429/503 は Retry-After に従って待ち直す */
  async function raw(path: string, init: RequestInit = {}, attempt = 0): Promise<Response> {
    const res = await fetchImpl(path.startsWith("http") ? path : `${GRAPH}/v1.0${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await token()}`, ...(init.headers ?? {}) },
    });
    if ((res.status === 429 || res.status === 503) && attempt < 5) {
      await new Promise((r) => setTimeout(r, Number(res.headers.get("Retry-After") ?? 2) * 1000));
      return raw(path, init, attempt + 1);
    }
    return res;
  }

  async function json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await raw(path, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
    if (!res.ok) throw new GraphError(res.status, `graph ${res.status} ${path} ${await res.text().catch(() => "")}`);
    return (res.status === 204 ? null : await res.json()) as T;
  }

  return { raw, json };
}
export type Graph = ReturnType<typeof graphClient>;
