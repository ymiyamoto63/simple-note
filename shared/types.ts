/** 1ページ = OneDrive（SharePoint ドキュメントライブラリ）上の .md ファイル1つ */
export type Page = {
  id: string; // ULID。ファイル先頭の front matter に書く
  title: string;
  body: string;
  folder: string | null;
  tags: string[];
  pinned: boolean;
  etag: string | null; // 最後に読み書きしたファイルの eTag。null = まだ保存していない
  itemId: string | null; // driveItem の ID
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
};

export type VersionMeta = { id: string; author: string; createdAt: number; count: number };
export type TrashItem = { itemId: string; title: string; deletedAt: number; deletedBy: string };
