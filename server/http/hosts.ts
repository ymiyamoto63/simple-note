import { isIP } from "node:net";

/**
 * どの名前で開かれたかを確かめる。
 * 認証が無いので、よそのサイトが自分の名前の宛先を社内サーバーに書き換える手口（DNS リバインディング）を使うと、
 * 社員のブラウザを通して全ページを読めてしまう。インターネットで取れる名前は、.env の TLS_HOSTS か証明書にあるものだけを通す。
 * IP アドレス・ドットの無い名前・社内専用の名前（.local など）は、よそのサイトが名乗れないのでそのまま通す
 */
const PRIVATE = /\.(?:local|localhost|localdomain|lan|internal|intranet|corp|home|private|home\.arpa)$/;

/** Host ヘッダーから番号を除いた名前 */
export function hostName(host: string): string {
  const h = host.trim().toLowerCase();
  const v6 = /^\[([^\]]*)\](?::\d+)?$/.exec(h);
  return v6 ? v6[1] : h.replace(/:\d+$/, "").replace(/\.$/, "");
}

const listed = (name: string, names: string[]) =>
  names.some((n) => {
    const want = n.toLowerCase();
    // 証明書の *.example.co.jp は、1段だけ当てはまる
    return want.startsWith("*.") ? name.slice(name.indexOf(".")) === want.slice(1) && name.includes(".") : name === want;
  });

export function allowedHost(host: string, names: string[]): boolean {
  const name = hostName(host);
  return !!name && (isIP(name) > 0 || !name.includes(".") || PRIVATE.test(name) || listed(name, names));
}

/** 別のサイトの画面から来た書き込みや接続ではないか。origin はブラウザが付けるもので、無ければブラウザの外からの利用 */
export function ownOrigin(origin: string | undefined, host: string, names: string[]): boolean {
  if (!origin) return true;
  const o = URL.parse(origin);
  // 手前に置いたプロキシが Host を書き換える時のために、設定にある名前も認める
  return !!o && (o.host === host.trim().toLowerCase() || o.host === hostName(host) || listed(hostName(o.host), names));
}
