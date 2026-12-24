import type { Page, PageFile, ReadAsk, ServerStatus, TrashItem, VersionMeta } from "../../../shared/types";

export type SaveResult = { ok: true; etag: string; itemId: string; updatedAt: number } | { ok: false; current: Page | null };

/**
 * reset はサーバーのデータが別物になった（バックアップから戻した・作り直した）印で、changed は全件。
 * at があれば、その時刻より後の変更はサーバーから失われている
 */
export type PullResult = { changed: Page[]; removed: string[]; reset?: { at: number | null } };

export type RelayHandlers = {
  onChanged: () => void;
  /** 読んだ確認が変わった */
  onReads: () => void;
  onPresence: (pageId: string, editors: { email: string; at: number }[]) => void;
  onPresencePing: (pageId: string, email: string, at: number) => void;
};

/** サーバーが返したエラー。通信できなかった時（TypeError など）と区別する */
export class ServerError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(status === 413 ? "大きすぎて保存できません" : `サーバーエラー ${status}`);
    this.status = status;
  }
}

/** 保存先の差し替え口。本番は社内サーバー、デモはブラウザ内のモック */
export interface Remote {
  /** 自分の名前。まだ入れていなければ null */
  init(): Promise<string | null>;
  login(name?: string): Promise<void>;
  /** 前回からの変更（delta）。初回は全件 */
  pull(): Promise<PullResult>;
  /** keep なら、置き換える前の版を必ず履歴に残す */
  save(p: Page, baseEtag: string | null, savedTitle: string | null, keep?: boolean): Promise<SaveResult>;
  trash(p: Page): Promise<void>;
  restore(itemId: string): Promise<Page | null>;
  listTrash(): Promise<TrashItem[]>;
  /** ゴミ箱のページを今すぐ完全に消す */
  purge(itemId: string): Promise<void>;
  /** ページ（履歴も含む）で使っている添付。デモには無い */
  files?(p: Page): Promise<PageFile[]>;
  /** 添付を完全に消す。デモには無い */
  removeFile?(name: string): Promise<void>;
  /** ページを書いたことのある人の名前。デモには無い */
  names?(): Promise<string[]>;
  /** サーバーの調子。デモには無い */
  status?(): Promise<ServerStatus | null>;
  /** ページは変えずに、使われなかった版を履歴に残す。デモには無い */
  keepVersion?(p: Page): Promise<void>;
  /** 読んだ確認（全ページ分） */
  reads(): Promise<ReadAsk[]>;
  /** names の人に頼む。null なら確認を終える */
  askRead(pageId: string, names: string[] | null): Promise<void>;
  /** 自分が読んだことにする・取り消す */
  markRead(pageId: string, on: boolean): Promise<void>;
  versions(p: Page): Promise<VersionMeta[]>;
  versionContent(p: Page, versionId: string): Promise<{ title: string; body: string }>;
  /** 添付を保存し、本文に書く URL を返す */
  upload(file: Blob, name: string): Promise<{ url: string }>;
  /** 相対 URL の添付を表示用の blob: URL にする */
  fileUrl(rel: string): Promise<string>;
  /** 変更の即時通知（本文は通さない）。無ければ定期確認だけで動く */
  relay?: {
    connect(h: RelayHandlers): void;
    changed(pageId: string): void;
    presence(pageId: string, editing: boolean): void;
  };
}
