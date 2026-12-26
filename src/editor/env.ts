import { type EditorState, Facet } from "@codemirror/state";
import type { Page } from "../../shared/types";
import type { EvmTarget, PanelKind } from "../features/copilot/domain/panels";
import type { CopilotPrompt } from "../features/copilot/domain/prompts";
import type { Past } from "../features/evm/domain/past";
import type { Rates } from "../features/evm/domain/rates";
import type { Timesheets } from "../features/evm/domain/timesheet";
import type { Glossary } from "../features/glossary/domain/glossary";

/** エディタから外の世界（ページ一覧・遷移・アップロード）に触るための窓口 */
export type EditorEnv = {
  pageId: string;
  pages: () => Iterable<Page>;
  /** まだあるページか（消したページへのリンクを見分ける） */
  hasPage: (id: string) => boolean;
  navigate: (path: string) => void;
  /** 本文の from〜to（同じ位置なら、その見出しの節）を新しいページに切り出す */
  takeOut: (from: number, to: number) => void;
  createPage: (title: string) => Page;
  upload: (file: File) => Promise<{ url: string; name: string }>;
  /** 本文の一部を置き換える。エディタを閉じた後に終わったアップロードを反映する */
  replaceInPage: (from: string, to: string) => void;
  /** 今のページ名（Copilot のプロンプトに差し込む） */
  title: () => string;
  /** @ の後に出す名前（アカウントのある人と、ページを書いたことのある人） */
  people: () => string[];
  /** 自分の名前（作業記録のチェックに残す） */
  me: () => string;
  /** 今の用語集 */
  glossary: () => Glossary;
  /** 今の単価表 */
  rates: () => Rates;
  /** 今の全員の実績表 */
  timesheets: () => Timesheets;
  /** このページの、過ぎた日の終わりの本文。取りに行っている間は loading を返し、届いたら工数管理表を描き直す */
  pastBody: (day: Date) => Past;
  /** ほかのページが変わったら知らせる（差し込みの描き直し） */
  watchPage: (id: string, fn: () => void) => () => void;
  /** 画像を大きく出す。src は本文に書いてある URL */
  openImage: (url: string, alt: string, src: string) => void;
  /** 図（SVG）を大きく出す */
  openDiagram: (svg: string) => void;
  /** ページ情報（種類・状態・説明など）の入力欄を開く */
  editInfo: () => void;
  /** 添付の PDF を画面の中で開く */
  openPdf: (url: string, name: string) => void;
  copilot: {
    prompts: () => CopilotPrompt[];
    send: (prompt: CopilotPrompt, vars: { selection: string; title: string }) => void;
    open: () => void;
    editPrompts: () => void;
    /** ページの中の受け渡し（議事録の仕上げなど）を始める */
    start: (kind: PanelKind, evm?: EvmTarget) => void;
  };
  /** 消した集計（人ごと・端末ごと）。table は見出しと「同じ見出しの何個目か」 */
  totals: { isHidden: (table: string, part: TotalPart) => boolean; setHidden: (table: string, part: TotalPart, on: boolean) => void };
  toggles: { get: () => SavedToggles; save: (v: ToggleOpenMap) => void };
};

/** 表の集計のうち、右端の列か、下の行か */
export type TotalPart = "column" | "row";

/** トグルの開閉（人ごと・端末ごと）。キーは summary の文字＋同じ文字の何個目か */
export type ToggleOpenMap = Record<string, boolean>;
/** 保存済みの値。配列は以前の形式（トグルの通し番号）で、読み込み時に読み替える */
export type SavedToggles = ToggleOpenMap | (boolean | null)[];

/** 窓口を渡さずに作ったエディタ（試験など）では null */
export const editorEnv = Facet.define<EditorEnv, EditorEnv | null>({ combine: ([env]) => env ?? null });
/** 窓口が無いと成り立たない所で使う */
export function envOf(state: EditorState): EditorEnv {
  const env = state.facet(editorEnv);
  if (!env) throw new Error("エディタに窓口（editorEnv）が渡されていません");
  return env;
}
