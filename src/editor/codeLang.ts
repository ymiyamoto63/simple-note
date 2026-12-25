import { LanguageDescription } from "@codemirror/language";
import { endsInFence } from "../../shared/fence";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";

/** @codemirror/language-data が知らない書き方を、知っている名前に読み替える */
const ALIASES: Record<string, string> = { py: "python", ps1: "powershell", pwsh: "powershell", ps: "powershell", zsh: "shell", console: "shell", "c#": "csharp" };

const normalizeCodeInfo = (info: string) => {
  const name = info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return ALIASES[name] ?? name;
};

/** markdown() の codeLanguages に渡す。言語の実体は使う時に読み込まれる */
export const codeLanguages = (list: readonly LanguageDescription[]) => (info: string) =>
  list.length ? LanguageDescription.matchLanguageName(list, normalizeCodeInfo(info), true) : null;

/** ``` の後ろに入れる言語の候補（label は表示、insert は本文に入る名前） */
const CODE_LANGS: { label: string; insert: string }[] = [
  { label: "Python", insert: "python" },
  { label: "C#", insert: "csharp" },
  { label: "Java", insert: "java" },
  { label: "XML", insert: "xml" },
  { label: "JavaScript", insert: "javascript" },
  { label: "TypeScript", insert: "typescript" },
  { label: "JSON", insert: "json" },
  { label: "SQL", insert: "sql" },
  { label: "Bash", insert: "bash" },
  { label: "PowerShell", insert: "powershell" },
  { label: "YAML", insert: "yaml" },
  { label: "HTML", insert: "html" },
  { label: "CSS", insert: "css" },
];

/**
 * コードブロックの開始行 ``` の直後で言語を選ぶ補完。閉じる側の ``` では出さない。
 * 何も打っていない時は明示的に開いた時（/コード の直後）だけ出す（``` + Enter で勝手に言語が入らないように）
 */
export function codeLangSource(ctx: CompletionContext): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const m = /^(\s*```)([\w#+-]*)$/.exec(line.text.slice(0, ctx.pos - line.from));
  if (!m || line.text.slice(ctx.pos - line.from).trim()) return null;
  if (endsInFence(ctx.state.doc.sliceString(0, line.from))) return null;
  const [, fence = "", typed = ""] = m;
  const q = typed.toLowerCase();
  if (!q && !ctx.explicit) return null;
  const options = CODE_LANGS.filter((l) => !q || l.label.toLowerCase().startsWith(q) || l.insert.startsWith(q)).map(
    (l, i): Completion => ({
      label: l.label,
      type: "code-lang",
      boost: -i,
      // 言語を入れたら中身の行へ移る（次の行がなければ行末のまま）
      apply: (view, _c, from, to) => {
        const end = view.state.doc.lineAt(to).to;
        const shift = l.insert.length - (to - from);
        const anchor = end < view.state.doc.length ? end + 1 + shift : from + l.insert.length;
        view.dispatch({ changes: { from, to, insert: l.insert }, selection: { anchor } });
      },
    }),
  );
  if (!options.length) return null;
  return { from: line.from + fence.length, filter: false, options };
}
