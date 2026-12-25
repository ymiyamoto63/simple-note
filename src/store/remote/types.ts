import type { Member, Page, PageFile, Profile, ReadAsk, ServerStatus, TrashItem, VersionMeta } from "../../../shared/types";

export type SaveResult = { ok: true; etag: string; updatedAt: number } | { ok: false; current: Page | null };

/**
 * reset はサーバーのデータが別物になった（バックアップから戻した・作り直した）印で、changed は全件。
 * at があれば、その時刻より後の変更はサーバーから失われている
 * workspaces は残しておくワークスペースの全部、workspaceOrder は手で並べた物の位置の全部、notebooks はノートブックの全部で、前回から変わった時だけ入る
 */
export type PullResult = { changed: Page[]; removed: string[]; workspaces?: string[]; workspaceOrder?: [string, number][]; notebooks?: string[]; reset?: { at: number | null } };

/** 画面で起きたエラー */
export type ScreenError = { message: string; stack: string; path: string; version: string };

export type LiveHandlers = {
  onChanged: () => void;
  /** 読んだ確認が変わった */
  onReads: () => void;
  onPresence: (pageId: string, editors: { name: string; at: number }[]) => void;
  onPresencePing: (pageId: string, name: string, at: number) => void;
};

/** サーバーが返したエラー。通信できなかった時（TypeError など）と区別する */
export class ServerError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(status === 413 ? "大きすぎて保存できません" : `サーバーエラー ${status}`);
    this.status = status;
  }
  /** 中身を受け付けてもらえない。同じ物を送り直しても通らない（401 はログインし直せば通るので含めない） */
  get refused() {
    return this.status < 500 && this.status !== 401;
  }
}

/** 保存先の差し替え口。本番は社内サーバー、デモはブラウザ内のモック */
export interface Remote {
  /** ログインしている人。いなければ null。後からログインが切れた時は onSignedOut を呼ぶ */
  init(onSignedOut: () => void): Promise<Member | null>;
  /** ログインと登録。断られたら、画面に出せる文のエラーになる。デモには無い */
  signIn?(email: string, password: string): Promise<Member>;
  register?(a: { email: string; password: string; name: string }): Promise<Member>;
  signOut?(): Promise<void>;
  changePassword?(current: string, next: string): Promise<void>;
  /** 自分のプロファイルを書き換える */
  saveProfile(p: Profile): Promise<Member>;
  /** 自分のプロファイル画像を付け替える。null なら外す */
  saveAvatar(image: Blob | null): Promise<Member>;
  /** アカウントを作った全員 */
  members(): Promise<Member[]>;
  /** 前回からの変更。初回は全件 */
  pull(): Promise<PullResult>;
  /** keep なら、置き換える前の版を必ず履歴に残す */
  save(p: Page, baseEtag: string | null, keep?: boolean): Promise<SaveResult>;
  trash(p: Page): Promise<void>;
  /** 残しておくワークスペースに足す・外す・並べる（null は名前の順に戻す）・ノートブックの印を付け外しする */
  changeWorkspaces(add: string[], remove: string[], order: [string, number | null][], notebooks: [string, boolean][]): Promise<void>;
  restore(id: string): Promise<Page | null>;
  listTrash(): Promise<TrashItem[]>;
  /** ゴミ箱のページを今すぐ完全に消す */
  purge(id: string): Promise<void>;
  /** ページ（履歴も含む）で使っている添付。デモには無い */
  files?(p: Page): Promise<PageFile[]>;
  /** 添付を完全に消す。デモには無い */
  removeFile?(name: string): Promise<void>;
  /** ページを書いたことのある人の名前。デモには無い */
  names?(): Promise<string[]>;
  /** サーバーの調子。デモには無い */
  status?(): Promise<ServerStatus | null>;
  /** 画面で起きたエラーを、サーバーの記録に残す。デモには無い */
  sendError?(e: ScreenError): Promise<void>;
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
  /** 変更と「編集中」の合図（本文は通さない） */
  live: {
    connect(h: LiveHandlers): void;
    presence(pageId: string, editing: boolean): void;
  };
}
