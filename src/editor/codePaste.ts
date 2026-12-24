/** 貼った文字がソースコードやログかを見分け、コードブロックにする */

/** VS Code の言語の名前 → コードブロックに書く名前。ほかはそのまま使える */
const VSCODE: Record<string, string> = { typescriptreact: "tsx", javascriptreact: "jsx", shellscript: "bash", "objective-c": "objectivec", bat: "batch", dockercompose: "yaml", jsonc: "json", log: "" };
/** 文章として書いている物。コードブロックにすると読みにくい */
const PROSE = new Set(["markdown", "plaintext"]);

const LOG = /^\s*\[?(?:\d{4}[-/]\d\d[-/]\d\d[T ]\d\d:\d\d(?::\d\d)?|\d\d:\d\d:\d\d[.,]\d+|[A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d)/;
const LEVEL = /\b(?:ERROR|WARN(?:ING)?|INFO|DEBUG|TRACE|FATAL)\b/;
const LINES = [
  /[;{}]\s*$/, // 文の終わり・ブロック
  /^\s*[)\]}]+[;,)]*\s*$/,
  /^\s*at\s+[\w$.<>[\] ]+\(.*\)\s*$|^\s*at (?:\/|file:|[A-Z]:\\)/, // スタックトレース
  /^\s*File ".*", line \d+/,
  /^\s*(?:Traceback \(|Caused by: |\.\.\. \d+ more$|[\w.]+(?:Exception|Error):)/,
  /^\s*(?:import|from|export|def|class|function|const|let|var|public|private|protected|static|return|package|using|namespace|async|await|func|fn|interface|struct|enum)\s+[\w{*("'.$<]/,
  /^\s*(?:if|for|while|switch|elif|else if|catch|foreach|except)\b.*[({:]\s*$/,
  /^\s*#(?:include|define|if|ifdef|endif|!\/)/,
  /^\s*(?:SELECT|INSERT INTO|UPDATE|DELETE FROM|FROM|WHERE|(?:LEFT |RIGHT |INNER )?JOIN|GROUP BY|ORDER BY|HAVING|VALUES|SET|AND|CREATE|ALTER|DROP|UNION)\b/,
  /^\s*(?:\$|PS [A-Z]:\\[^>]*>|[A-Z]:\\[^>]*>|[\w.-]+@[\w.-]+:\S*[$#]) ?\S/, // 端末
  /^\s*<\/?[\w:-]+(?:\s[^>]*)?\/?>.*$/, // タグ
  /^\s*"[^"]+"\s*:\s*\S/,
  /^\s*[\w.$[\]]+\s*(?:=|\+=|:=)\s*\S+.*[)\]"';\d]$/,
  /^\s*(?:\/\/|\/\*|\*\/)/,
];
const SQL = /^\s*(?:select\b[^]*\bfrom\b|insert\s+into\b|update\s+\S+\s+set\b|delete\s+from\b|(?:create|alter|drop)\s+(?:table|index|view|or\s+replace)\b|with\s+\w+\s+as\s*\()/i;

/** コードなら、コードブロックに書く言語（分からなければ空）。文章なら null */
export function codeLang(text: string, data: { html?: string; vscode?: string } = {}): string | null {
  const body = text.replace(/\r\n?/g, "\n").trim();
  const lines = body.split("\n").filter((l) => l.trim());
  if (lines.length < 2 || /^\s*(?:```|~~~)/m.test(body)) return null;
  const html = data.html ?? "";
  // Excel の表・自分でコピーした Markdown
  if (/<table\b/i.test(html)) return null;

  if (data.vscode) {
    let mode = "";
    try {
      mode = String(JSON.parse(data.vscode).mode ?? "");
    } catch {
      /* 形が変わっていたら中身で見分ける */
    }
    if (PROSE.has(mode)) return mode === "plaintext" ? guess(body, lines) : null;
    if (mode) return VSCODE[mode] ?? (/^[\w+#-]+$/.test(mode) ? mode : "");
  }
  // エディタからのコピーは、全体が等幅の1つの箱に入っている
  const editor = /^(?:[^<]|<(?:html|body|meta|!--)[^>]*>|<\/(?:head|title)>)*<(?:div|pre)[^>]*style="[^"]*(?:monospace|consolas|menlo|courier|monaco)/i.test(html);
  if (editor) return guess(body, lines) ?? "";
  // Web ページや Word の文章は、書式を活かす貼り方に任せる
  if (/<(?:p|h[1-6]|ul|ol|li|article)\b/i.test(html)) return null;
  return guess(body, lines);
}

function guess(body: string, lines: string[]): string | null {
  if (/^[[{]/.test(body)) {
    try {
      JSON.parse(body);
      return "json";
    } catch {
      /* JSON ではない */
    }
  }
  // Markdown で書いた文章
  if (lines.some((l) => /^\s*(?:[-*+] \[[ xX]\] |\|.*\|\s*$|[-*+] .*[。、])/.test(l))) return null;
  const sql = SQL.test(body);
  const prose = lines.filter((l) => /[。、]\s*$/.test(l) && !/^\s*(?:\/\/|#|--|\*)/.test(l)).length;
  const code = lines.filter((l) => LINES.some((re) => re.test(l)) || (LOG.test(l) && (LEVEL.test(l) || l.length > 40))).length;
  if (sql && (/;\s*$/.test(body) || code >= 2) && !prose) return "sql";
  if (code < 2 || code / lines.length < 0.5 || prose > lines.length * 0.2) return null;
  if (/^\s*<(?:\?xml|!doctype|[\w:-]+[ >])/i.test(body)) return /<(?:!doctype html|html|div|body)\b/i.test(body) ? "html" : "xml";
  if (/^\s*(?:def \w+\(.*\).*:|class \w+.*:|from [\w.]+ import .+)$/m.test(body) && !/[;{]\s*$/m.test(body)) return "python";
  return "";
}

/** 中に ``` があっても途中で閉じないように、それより長い記号で包む */
export function fenced(text: string, lang: string): string {
  const body = text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  const mark = "`".repeat(Math.max(3, ...(body.match(/`{3,}/g) ?? []).map((m) => m.length + 1)));
  return `${mark}${lang}\n${body}\n${mark}`;
}
