/**
 * バックアップに添える設定の控え。.env そのものはコンテナから見えないので、届いた値から同じ形で書き出す。
 * パスワードにあたる値は書かない（バックアップ先は NAS など、サーバーより多くの人が触れることがある）
 */
const NAMES = [
  "PORT", "HTTPS_PORT", "HTTPS", "TLS_HOSTS", "TLS_CERT", "TLS_KEY", "BACKUP_PATH", "BACKUP_HOUR", "BACKUP_KEEP_DAYS", "BACKUP_HOURLY_DAYS", "LOG_KEEP_DAYS", "ADMIN_MAIL", "NOTE_EXPORT_DIR",
  "M365_TENANT_ID", "M365_CLIENT_ID", "SP_SITE", "SP_LIBRARY", "SP_COPY_MINUTES", "MEETING_USERS", "MEETING_FOLDER", "MEETING_POLL_MINUTES",
  "SMTP_HOST", "SMTP_PORT", "SMTP_TLS", "SMTP_FROM", "SMTP_USER", "TEAMS_DUE_HOUR", "PUBLIC_URL",
];
const SECRETS = [
  { name: "M365_CLIENT_SECRET", again: "Microsoft Entra 管理センターで作り直してください" },
  { name: "TEAMS_CHANNEL_MAIL", again: "Teams のチャネルの「メールアドレスを取得」からコピーし直してください" },
  { name: "SMTP_PASSWORD", again: "メールサーバーの管理者に確かめてください" },
];

/** HOST_ の付いた値は、コンテナの外での値（compose.yaml が渡す）。中の値と違うので、そちらを使う */
export function settingsText(env: Record<string, string | undefined>): string {
  const lines = NAMES.flatMap((name) => {
    const value = env[`HOST_${name}`] ?? env[name];
    return value ? [`${name}=${value}`] : [];
  });
  for (const { name, again } of SECRETS) if (env[name]) lines.push(`# ${name} は安全のため控えていません。${again}`);
  return ["# サクノの .env の控え（自動）。戻す時は .env としてコピーする", ...lines, ""].join("\n");
}
