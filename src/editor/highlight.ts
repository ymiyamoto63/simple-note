import { HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

/** 本文とコードの色分け */
export const highlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, class: "tok-link" },
  { tag: t.url, class: "tok-url" },
  { tag: t.monospace, class: "tok-mono" },
  { tag: t.keyword, class: "tok-keyword" },
  { tag: [t.string, t.special(t.string)], class: "tok-string" },
  { tag: t.comment, class: "tok-comment" },
  { tag: [t.number, t.bool, t.atom], class: "tok-number" },
  { tag: [t.function(t.variableName), t.propertyName], class: "tok-fn" },
  { tag: [t.typeName, t.className], class: "tok-type" },
  { tag: t.processingInstruction, class: "tok-meta" },
  { tag: t.meta, class: "tok-meta" },
]);
