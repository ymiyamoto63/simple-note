import { okfText, readOkf } from "../../../../shared/okf";
import type { Page } from "../../../../shared/types";
import { fenceScanner } from "../../../note/fence";
import { escapeRe } from "../../../note/loose";
import { isBlankNote } from "../../../note/newNote";
import { splitRow } from "../../tables/domain/table";
import { plainText } from "../../tasks/domain/tasks";

/**
 * 用語集。題名が「用語集」で終わるページの表（1列目が用語、残りが意味）と「- 用語：意味」の行、
 * それに、ページ情報の種類が「用語」のページ（題名が用語、説明か本文の最初の行が意味）を集める。
 */
export type Term = { term: string; meaning: string; pageId: string; page: string };
export type Glossary = { terms: Map<string, Term>; pattern: RegExp | null };

const MAX_MEANING = 300;
const isList = (title: string) => /用語集$|^用語(?:一覧|集)/.test(title.trim());

export function termsOf(page: Pick<Page, "id" | "title" | "body">): Term[] {
  const out: Term[] = [];
  const add = (names: string, meaning: string) => {
    const text = plainText(meaning.replace(/<br\s*\/?>/gi, " ")).slice(0, MAX_MEANING);
    // 「API、エーピーアイ」のように並べて書いた呼び名は、どれでも引ける。1文字の用語は本文のあちこちに当たるので使わない
    for (const term of plainText(names).split(/[、,]/).map((s) => s.trim())) if (term.length > 1 && text) out.push({ term, meaning: text, pageId: page.id, page: page.title || "無題" });
  };
  const okf = page.body.startsWith("---") ? readOkf(page.body) : null;
  const lines = page.body.slice(okf?.end ?? 0).split("\n");
  if (okfText(okf, "type") === "用語") {
    const first = lines.find((l) => l.trim() && !isBlankNote(l) && !l.startsWith("#"));
    add(page.title, okfText(okf, "description") || (first ?? ""));
    return out;
  }
  if (!isList(page.title)) return out;
  const inFence = fenceScanner();
  lines.forEach((l, i) => {
    if (inFence(l)) return;
    if (/^\s*\|/.test(l)) {
      const rule = /^\s*\|?[\s:|-]+$/;
      if (rule.test(l) || rule.test(lines[i + 1] ?? "")) return;
      const [name = "", ...rest] = splitRow(l);
      add(name, rest.filter(Boolean).join("　"));
      return;
    }
    const [, name = "", meaning = ""] = /^\s*[-*+]\s+(.{1,60}?)\s*[:：]\**\s*(.+)$/.exec(l) ?? [];
    if (name && !/https?$/.test(name)) add(name, meaning);
  });
  return out;
}

/** 英数字とカタカナの用語は、別の言葉の一部には当てない（「API」と「RAPID」、「サーバ」と「サーバー」） */
function bounded(term: string) {
  const edge = (c: string) => (/[A-Za-z0-9_]/.test(c) ? "[A-Za-z0-9_]" : /[ァ-ヺー]/.test(c) ? "[ァ-ヺー]" : "");
  const a = edge(term.charAt(0));
  const b = edge(term.slice(-1));
  return `${a && `(?<!${a})`}${escapeRe(term)}${b && `(?!${b})`}`;
}

export function buildGlossary(list: Term[]): Glossary {
  const terms = new Map<string, Term>();
  for (const t of list) if (!terms.has(t.term)) terms.set(t.term, t);
  const names = [...terms.keys()].sort((a, b) => b.length - a.length);
  return { terms, pattern: names.length ? new RegExp(names.map(bounded).join("|"), "g") : null };
}

const cache = new WeakMap<Page, Term[]>();
const NONE: Term[] = [];
let last: { key: Term[][]; glossary: Glossary } = { key: [], glossary: buildGlossary([]) };
/** 今の用語集。用語のページが変わっていなければ、前と同じ物を返す */
export function glossaryOf(pages: Iterable<Page>, skipFolder = ""): Glossary {
  const key: Term[][] = [];
  for (const p of pages) {
    let t = cache.get(p);
    if (!t) cache.set(p, (t = isList(p.title) || p.body.startsWith("---") ? termsOf(p) : NONE));
    if (t.length && p.folder !== skipFolder) key.push(t);
  }
  if (key.length !== last.key.length || key.some((k, i) => k !== last.key[i])) last = { key, glossary: buildGlossary(key.flat()) };
  return last.glossary;
}
