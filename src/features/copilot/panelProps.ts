import type { Page } from "../../../shared/types";
import type { EvmTarget } from "./domain/panels";
import type { Glossary } from "../glossary/domain/glossary";

export type PanelProps = {
  page: Page;
  /** 選んでいた部分（空ならページ全体）と、その位置 */
  part: string;
  from: number;
  /** 表の上のボタンから始めた、工数管理表の評価 */
  evm?: EvmTarget;
  people: string[];
  glossary: Glossary;
  /** 答えを読むだけの形で描く */
  render: (text: string, done: () => void) => HTMLElement;
  canDraw: (code: string) => Promise<boolean>;
  /** 本文を書き換える。rewrite は今の本文から新しい本文を作り、入れられなければ null。line は最初に見せる行 */
  onApply: (rewrite: (body: string) => string | null, message: string, line: string) => void;
  onClose: () => void;
};
