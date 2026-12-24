/**
 * 貼り付けた HTML（Copilot の回答・Web ページ・Word など）を Markdown にする。本文をただの Markdown に保つため。
 * 依存ライブラリなしの小さな変換。見出し・段落・強調・リンク・画像・リスト（入れ子・チェック）・引用・コード・表・区切り線に対応。
 * 分からないタグは中身の文字だけを残す。
 */

/** 書式付きで貼る価値がある HTML か（ただの1行の文字なら普通の貼り付けに任せる） */
export function looksLikeRichHtml(html: string): boolean {
  return /<(h[1-6]|ul|ol|li|table|pre|blockquote|strong|b|em|i|a\s|code|img|hr)\b/i.test(html);
}

export function htmlToMarkdown(html: string, parser: DOMParser = new DOMParser()): string {
  const doc = parser.parseFromString(html, "text/html");
  // Word・Outlook のコメントや style は捨てる
  doc.querySelectorAll("style,script,meta,link,title,head").forEach((n) => n.remove());
  const md = blocks(doc.body, 0).replace(/\n{3,}/g, "\n\n").trim();
  return md;
}

const ELEMENT = 1;
const TEXT = 3;

const BLOCK = new Set(["p", "div", "section", "article", "header", "footer", "main", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "blockquote", "table", "hr", "figure", "dl", "dt", "dd"]);

const tag = (n: Node) => (n.nodeType === ELEMENT ? (n as Element).tagName.toLowerCase() : "");

function isBlock(n: Node) {
  return BLOCK.has(tag(n));
}

/** ブロック要素を並べる。インラインが続く所は1段落にまとめる */
function blocks(parent: Node, depth: number): string {
  const out: string[] = [];
  let inline: Node[] = [];
  const flush = () => {
    const s = inlines(inline).replace(/[ \t]+\n/g, "\n").trim();
    if (s) out.push(s);
    inline = [];
  };
  for (const c of Array.from(parent.childNodes)) {
    if (isBlock(c)) {
      flush();
      const b = block(c as Element, depth);
      if (b) out.push(b);
    } else inline.push(c);
  }
  flush();
  return out.join("\n\n");
}

function block(el: Element, depth: number): string {
  const t = tag(el);
  if (/^h[1-6]$/.test(t)) {
    const s = oneLine(inlines(Array.from(el.childNodes)));
    return s ? "#".repeat(Number(t[1])) + " " + s : "";
  }
  switch (t) {
    case "hr":
      return "---";
    case "pre": {
      const code = el.querySelector("code");
      const lang = /language-([\w+-]+)/.exec(code?.className ?? el.className)?.[1] ?? "";
      const text = (el.textContent ?? "").replace(/\n$/, "");
      const ticks = text.includes("```") ? "````" : "```";
      return `${ticks}${lang}\n${text}\n${ticks}`;
    }
    case "blockquote":
      return blocks(el, depth)
        .split("\n")
        .map((l) => (l ? "> " + l : ">"))
        .join("\n");
    case "ul":
    case "ol":
      return list(el, depth);
    case "li": // ul / ol の外にはぐれた項目
      return "- " + blocks(el, depth + 1);
    case "table":
      return table(el);
    default:
      return blocks(el, depth);
  }
}

function list(el: Element, depth: number): string {
  const ordered = tag(el) === "ol";
  let n = Number(el.getAttribute("start") ?? 1) || 1;
  const lines: string[] = [];
  for (const li of Array.from(el.children)) {
    if (tag(li) !== "li") continue;
    let marker = ordered ? `${n++}. ` : "- ";
    // チェックボックス付きの項目
    const box = li.querySelector(":scope > input[type=checkbox], :scope > p > input[type=checkbox]") as HTMLInputElement | null;
    if (box) {
      marker += box.hasAttribute("checked") ? "[x] " : "[ ] ";
      box.remove();
    }
    const body = blocks(li, depth + 1);
    const pad = " ".repeat(marker.length);
    const [first, ...rest] = body.split("\n");
    // 項目の中の段落の間の空行は詰める（緩いリストにしない）
    const restLines = rest.filter((l, i) => !(l === "" && /^\s*([-*+]|\d+\.) /.test(rest[i + 1] ?? "")));
    lines.push(marker + (first ?? "") + restLines.map((l) => "\n" + (l ? pad + l : "")).join(""));
  }
  return lines.join("\n");
}

function table(el: Element): string {
  const rows = Array.from(el.querySelectorAll("tr")).filter((tr) => tr.closest("table") === el);
  if (!rows.length) return "";
  const cells = rows.map((tr) => Array.from(tr.children).filter((c) => /^t[hd]$/.test(tag(c))).map((c) => oneLine(inlines(Array.from(c.childNodes))).replace(/\|/g, "\\|")));
  const width = Math.max(...cells.map((r) => r.length));
  if (!width) return "";
  const fill = (r: string[]) => [...r, ...Array(width - r.length).fill("")];
  const [head = [], ...body] = cells.map(fill);
  const line = (r: string[]) => "| " + r.join(" | ") + " |";
  return [line(head), line(Array(width).fill("---")), ...body.map(line)].join("\n");
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

function inlines(nodes: Node[]): string {
  let s = "";
  for (const n of nodes) s += inline(n);
  return s;
}

function wrap(mark: string, inner: string) {
  const [, before = "", text = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner) ?? [];
  return text ? `${before}${mark}${text}${mark}${after}` : inner;
}

function inline(n: Node): string {
  if (n.nodeType === TEXT) return (n.textContent ?? "").replace(/\s+/g, " ").replace(/([\\`*])/g, "\\$1"); // [ ] _ は日本語の文中で崩れにくいので逃がさない
  if (n.nodeType !== ELEMENT) return "";
  const el = n as Element;
  const t = tag(el);
  const inner = () => inlines(Array.from(el.childNodes));
  // Word は太字を style で表す
  const style = el.getAttribute("style") ?? "";
  switch (t) {
    case "br":
      return "\n";
    case "strong":
    case "b":
      return wrap("**", inner());
    case "em":
    case "i":
      return wrap("*", inner());
    case "del":
    case "s":
    case "strike":
      return wrap("~~", inner());
    case "code": {
      const text = el.textContent ?? "";
      const ticks = text.includes("`") ? "``" : "`";
      return text ? `${ticks}${text}${ticks}` : "";
    }
    case "a": {
      const href = el.getAttribute("href") ?? "";
      const label = inner().trim();
      if (!href || href.startsWith("javascript:") || href.startsWith("#")) return label;
      return `[${label || href}](${href.replace(/\)/g, "%29").replace(/ /g, "%20")})`;
    }
    case "img": {
      const src = el.getAttribute("src") ?? "";
      if (!src || src.startsWith("data:") || src.startsWith("blob:") || src.startsWith("file:")) return ""; // 埋め込み画像は画像ファイルとしての貼り付けに任せる
      return `![${(el.getAttribute("alt") ?? "").replace(/[[\]]/g, "")}](${src})`;
    }
    case "input":
      return "";
    default:
      if (isBlock(el)) return "\n" + blocks(el, 0) + "\n";
      if (/font-weight:\s*(bold|[6-9]00)/i.test(style)) return wrap("**", inner());
      if (/font-style:\s*italic/i.test(style)) return wrap("*", inner());
      return inner();
  }
}
