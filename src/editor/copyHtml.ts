import { GFM, parser as base } from "@lezer/markdown";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { readOkf } from "../../shared/okf";
import { imageName, imageWidth } from "../note/imageSize";
import { OWN_HTML } from "./ownHtml";
import { escapeHtml as escape } from "../note/html";
import { cellSpans, splitRow } from "../features/tables/domain/table";
import { cjkMarkdown } from "./cjk";
import { readCallout } from "../note/callout";
import { inCodeBlock } from "./inCode";

/**
 * コピーに書式（HTML）を付ける。Teams・Outlook・Word に貼ると、見出し・箇条書き・表のまま入る。
 * 文字だけの方（text/plain）は今までどおり Markdown なので、メモ帳やこのアプリに貼る時は変わらない。
 */
const parser = base.configure([GFM, cjkMarkdown]);

type Node = ReturnType<typeof parser.parse>["topNode"];

const CELL = 'style="border:1px solid #bbb;padding:4px 8px;text-align:';
/** 表示しない記号 */
const MARKS = new Set(["HighlightMark", "EmphasisMark", "StrikethroughMark", "CodeMark", "LinkMark", "HeaderMark", "QuoteMark", "ListMark", "TaskMarker", "URL", "LinkTitle"]);
const INLINE: Record<string, string> = { Emphasis: "em", StrongEmphasis: "strong", Strikethrough: "s", Highlight: "mark" };

/**
 * 書式の無い文章（ただの段落）なら null。text だけ渡せばよい。
 * read は画面の中で読む時（差し込み・発表表示）。画像も出し、書式が無くても返す
 */
export function markdownToHtml(text: string, origin = "", read = false): string | null {
  const src = dedent(text.slice(readOkf(text)?.end ?? 0));
  const tree = parser.parse(src);
  let rich = false;
  tree.iterate({ enter: (n) => void (rich ||= !["Document", "Paragraph", "Escape", "Entity"].includes(n.name)) });
  if (!rich && !read) return null;
  const slice = (n: { from: number; to: number }) => src.slice(n.from, n.to);
  /** アプリの中のリンク（/p/… や /f/…）は、外で開けるようサーバーの名前を付ける */
  const href = (url: string) => {
    const full = url.startsWith("/") ? origin + url : url.startsWith("www.") ? `https://${url}` : url;
    return /^(?:https?:|mailto:)/i.test(full) ? full : "";
  };
  const link = (url: string, label: string) => (href(url) ? `<a href="${escape(href(url))}">${label}</a>` : label);
  const plain = (s: string) => escape(s).replace(/\n[ \t]*(?:>[ \t]?)*/g, "<br>");

  function inline(n: Node, from = n.from, to = n.to): string {
    let out = "";
    let at = from;
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.to <= from || c.from >= to) continue;
      out += plain(src.slice(at, c.from));
      at = c.name === "QuoteMark" && src[c.to] === " " ? c.to + 1 : c.to;
      const tag = INLINE[c.name];
      if (tag) out += `<${tag}>${inline(c)}</${tag}>`;
      else if (c.name === "InlineCode") out += `<code>${escape(slice(c).replace(/^(`+)([^]*)\1$/, "$2"))}</code>`;
      else if (c.name === "FootnoteRef") out += `<sup>[${escape(slice(c).slice(2, -1))}]</sup>`;
      else if (c.name === "FootnoteMark") out += `<sup>[${escape(slice(c).slice(2, -2))}]</sup>`;
      else if (c.name === "Link" || c.name === "Image") {
        const [open, close] = c.getChildren("LinkMark");
        const url = c.getChild("URL");
        // [ ] だけで URL の無いものは、ただの文字
        if (!url || !open || !close) {
          out += plain(slice(c));
          continue;
        }
        const alt = src.slice(open.to, close.from);
        if (read && c.name === "Image") {
          out += `<img referrerpolicy="no-referrer" src="${escape(slice(url))}" alt="${escape(imageName(alt))}"${imageWidth(alt) ? ` width="${imageWidth(alt)}"` : ""}>`;
        }
        // 社内サーバーの画像は貼った先から読めないことがあるので、リンクにする
        else out += link(slice(url), c.name === "Image" ? `画像${imageName(alt) ? `（${escape(imageName(alt))}）` : ""}` : inline(c, open.to, close.from));
      } else if (c.name === "URL") out += link(slice(c), escape(slice(c)));
      else if (c.name === "Autolink") out += link(slice(c).slice(1, -1), escape(slice(c).slice(1, -1)));
      else if (c.name === "Escape") out += escape(slice(c).slice(1));
      else if (c.name === "Entity") out += slice(c);
      else if (c.name === "HardBreak") out += "<br>";
      else if (c.name === "HTMLTag") out += /^<br/i.test(slice(c)) ? "<br>" : "";
      else if (!MARKS.has(c.name)) out += inline(c);
    }
    return (out + plain(src.slice(at, to))).trim() === "" ? "" : out + plain(src.slice(at, to));
  }

  const blocks = (n: Node): string => {
    let out = "";
    for (let c = n.firstChild; c; c = c.nextSibling) out += block(c);
    return out;
  };
  function block(n: Node): string {
    const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(n.name);
    if (heading) return `<h${heading[1]}>${inline(n).trim()}</h${heading[1]}>`;
    switch (n.name) {
      case "Footnote":
      case "Paragraph":
        return `<p>${inline(n)}</p>`;
      case "BulletList":
        return `<ul>${blocks(n)}</ul>`;
      case "OrderedList": {
        const first = Number.parseInt(slice(n), 10);
        return `<ol${first > 1 ? ` start="${first}"` : ""}>${blocks(n)}</ol>`;
      }
      case "ListItem": {
        let out = "";
        // 項目の最初の段落は <p> にしない（貼った先で行間が空くため）
        for (let c = n.firstChild; c; c = c.nextSibling) out += c.name === "Paragraph" && !out ? inline(c) : c.name === "Task" ? task(c) : block(c);
        return `<li>${out}</li>`;
      }
      case "Blockquote":
      {
        const first = n.getChild("Paragraph");
        const line = first ? slice(first).split("\n")[0] ?? "" : "";
        const c = readCallout(line);
        if (!c || !first) return `<blockquote>${blocks(n)}</blockquote>`;
        // 注意書き。種類の名前を太字の1行にする
        const title = c.title ? inline(first, first.from + line.length - line.slice(c.length).trimStart().length, first.from + line.length) : c.label;
        const rest = first.from + line.length < first.to ? inline(first, first.from + line.length, first.to).replace(/^(?:<br>)+/, "") : "";
        let after = "";
        for (let x = first.nextSibling; x; x = x.nextSibling) after += block(x);
        return `<blockquote${read ? ` data-callout="${c.type.toLowerCase()}"` : ""}><p><strong>${title}</strong>${rest && `<br>${rest}`}</p>${after}</blockquote>`;
      }
      case "FencedCode":
      case "CodeBlock": {
        const info = read && n.getChild("CodeInfo");
        return `<pre${info ? ` data-lang="${escape(slice(info)).trim().toLowerCase()}"` : ""}><code>${n.getChildren("CodeText").map((c) => escape(slice(c))).join("")}</code></pre>`;
      }
      case "HorizontalRule":
        return "<hr>";
      case "Table":
        return table(n);
      case "HTMLBlock": {
        // トグルの見出しと、手で書いた HTML。タグは外して文字だけにする
        const s = slice(n)
          .split(/(<!--[^]*?-->|<[^>]*>)/)
          .map((t, i) => (i % 2 ? (/^<br/i.test(t) ? "<br>" : "") : plain(t)))
          .join("")
          .replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/g, "");
        return s && `<p>${/<summary/i.test(slice(n)) ? `<strong>${s}</strong>` : s}</p>`;
      }
      default:
        return MARKS.has(n.name) || n.name === "LinkReference" ? "" : blocks(n);
    }
  }
  const task = (n: Node) => {
    const mark = n.getChild("TaskMarker");
    return `${mark && /x/i.test(slice(mark)) ? "☑" : "☐"} ${inline(n, mark?.to).trim()}`;
  };
  function table(n: Node): string {
    const line = n.getChildren("TableDelimiter").map(slice).find((s) => s.includes("-")) ?? "";
    const align = splitRow(line).map((a) => (/^:.*:$/.test(a) ? "center" : a.endsWith(":") ? "right" : "left"));
    const row = (r: Node, tag: string) => {
      // 空のセルは木に出てこないので、| の位置からどの列かを決める
      const cells = r.getChildren("TableCell");
      const spans = cellSpans(slice(r));
      return `<tr>${align.map((a, i) => {
        const span = spans[i];
        const cell = span && cells.find((c) => c.from >= r.from + span.from && c.to <= r.from + span.to);
        return `<${tag} ${CELL}${a}">${cell ? inline(cell) : ""}</${tag}>`;
      }).join("")}</tr>`;
    };
    const head = n.getChild("TableHeader");
    return `<table style="border-collapse:collapse"><thead>${head ? row(head, "th") : ""}</thead><tbody>${n.getChildren("TableRow").map((r) => row(r, "td")).join("")}</tbody></table>`;
  }
  return `<div ${OWN_HTML}="">${blocks(tree.topNode)}</div>`;
}

/** 入れ子の項目だけを選んだ時に、字下げのせいでコードとみなされないようにする */
function dedent(s: string) {
  const lines = s.split("\n");
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return indent > 0 && Number.isFinite(indent) ? lines.map((l) => l.slice(indent)).join("\n") : s;
}

const LINE_START = /^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)+$/;

function selectedHtml(view: EditorView): string | null {
  const { ranges, main } = view.state.selection;
  if (ranges.length > 1 || main.empty) return null;
  const { doc } = view.state;
  if (inCodeBlock(view.state, main.from) && inCodeBlock(view.state, main.to)) return null;
  // 記号は隠れているので、「見出し」の文字から選んでも見出しとして扱う
  const line = doc.lineAt(main.from);
  const from = main.to > line.to && LINE_START.test(line.text.slice(0, main.from - line.from)) ? line.from : main.from;
  return markdownToHtml(doc.sliceString(from, main.to), location.origin);
}

/** コピーの中身は CodeMirror に任せ、その後で HTML を足す（切り取りでは消える前の選択範囲を使う） */
export const copyHtml = ViewPlugin.define((view) => {
  let html: string | null = null;
  const before = () => {
    try {
      html = selectedHtml(view);
    } catch {
      html = null; // 書式が付かないだけで、コピーはできる
    }
  };
  const after = (e: ClipboardEvent) => {
    if (html && e.defaultPrevented) e.clipboardData?.setData("text/html", html);
    html = null;
  };
  const events = ["copy", "cut"] as const;
  for (const name of events) {
    view.dom.addEventListener(name, before, true);
    view.dom.addEventListener(name, after);
  }
  return {
    destroy() {
      for (const name of events) {
        view.dom.removeEventListener(name, before, true);
        view.dom.removeEventListener(name, after);
      }
    },
  };
});
