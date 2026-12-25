/** ノート1枚 */
export type Page = {
  id: string; // ULID。書き出すファイルの先頭（OKF）にも入る
  title: string;
  body: string;
  /** ワークスペース。「開発/設計」のように / で入れ子にできる。null = 未分類 */
  folder: string | null;
  /** 左メニューで手で並べた時の、同じワークスペースの中での位置（小さいほど上）。無ければ、並べた物の下に名前の順で続く */
  position?: number | null;
  pinned: boolean;
  etag: string | null; // サーバーにある版の番号。null = まだ一度も保存していない
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
};

/** パスワードの長さの下限。画面の入力欄とサーバーの確認で同じ値を使う */
export const MIN_PASSWORD = 8;

/** 本人が書き換えられる項目。名前のほかは空でよい */
export const PROFILE_FIELDS = ["department", "title", "rank", "extension", "about"] as const;
export type Profile = { name: string } & Record<(typeof PROFILE_FIELDS)[number], string>;
/** アカウントを作った人。プロファイルは、ログインした全員に見える。avatar はプロファイル画像の URL（無ければ空） */
export type Member = Profile & { id: string; email: string; avatar: string };

/** サーバーの調子（/api/status）。disk の単位はバイト。取れない環境では null */
export type DiskSpace = { free: number; total: number } | null;
export type ServerStatus = {
  /** null = 自動バックアップを止めてある */
  backup: { last: { at: number; name: string; size: number; pages: number } | null; error: { at: number; message: string } | null; keepDays: number } | null;
  dataDisk: DiskSpace;
  backupDisk: DiskSpace;
  /** バックアップ先が本体と同じディスクにある（故障すると両方失う） */
  sameDisk: boolean;
  /** SharePoint にコピーできずに飛ばした物。次の回にまた試す */
  skipped: { title: string; error: string }[];
  /** 管理者に知らせてほしいこと。無ければ空 */
  warnings: string[];
};

export type VersionMeta = { id: string; author: string; createdAt: number };
/** ページ（履歴も含む）で使っている添付。current は今の本文にあるか、others は同じ物を使っているほかのページの数 */
export type PageFile = { name: string; label: string; size: number; current: boolean; others: number };
export type TrashItem = { id: string; title: string; deletedAt: number; deletedBy: string };
/** 「読んだ確認」。names が頼まれた人、reads が「読みました」を押した人 */
export type ReadAsk = { pageId: string; by: string; at: number; names: string[]; reads: { name: string; at: number }[] };
