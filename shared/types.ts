/** 1ページ = OneDrive（SharePoint ドキュメントライブラリ）上の .md ファイル1つ */
export type Page = {
  id: string; // ULID。書き出すファイルの先頭（OKF）にも入る
  title: string;
  body: string;
  /** ワークスペース。「開発/設計」のように / で入れ子にできる。null = 未分類 */
  folder: string | null;
  pinned: boolean;
  etag: string | null; // 最後に読み書きしたファイルの eTag。null = まだ保存していない
  itemId: string | null; // driveItem の ID
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
};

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

export type VersionMeta = { id: string; author: string; createdAt: number; count: number };
/** ページ（履歴も含む）で使っている添付。current は今の本文にあるか、others は同じ物を使っているほかのページの数 */
export type PageFile = { name: string; label: string; size: number; current: boolean; others: number };
export type TrashItem = { itemId: string; title: string; deletedAt: number; deletedBy: string };
/** 「読んだ確認」。names が頼まれた人、reads が「読みました」を押した人 */
export type ReadAsk = { pageId: string; by: string; at: number; names: string[]; reads: { name: string; at: number }[] };
