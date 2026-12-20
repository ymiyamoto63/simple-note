import { Facet } from "@codemirror/state";
import type { Page } from "../../shared/types";
import type { CopilotPrompt } from "../lib/copilot";

/** エディタから外の世界（ページ一覧・遷移・アップロード）に触るための窓口 */
export type EditorEnv = {
  pageId: string;
  pages: () => Iterable<Page>;
  navigate: (path: string) => void;
  createPage: (title: string) => Page;
  upload: (file: File) => Promise<{ url: string; name: string }>;
  /** 本文中の相対 URL（attachments/…）の添付を表示用の URL にする */
  fileUrl: (rel: string) => Promise<string>;
  /** 今のページ名（Copilot のプロンプトに差し込む） */
  title: () => string;
  copilot: { prompts: () => CopilotPrompt[]; url: () => string; editPrompts: () => void };
  toggles: { get: () => (boolean | null)[]; save: (v: (boolean | null)[]) => void };
};

export const editorEnv = Facet.define<EditorEnv, EditorEnv>({ combine: (v) => v[0] });
