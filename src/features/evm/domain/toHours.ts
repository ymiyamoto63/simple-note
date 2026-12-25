import { fenceScanner } from "../../../../shared/fence";
import { cellToText, isTableRule, setCell, splitRow } from "../../tables/domain/table";
import { parseNum } from "../../tables/domain/tableView";
import { evmColumns, isEffort, round2 } from "./evm";
import { daysIn, type Rates, type Unit } from "./rates";
import { judgeColumns, scaleJudged } from "./judge";
import { recordColumns } from "./record";

/**
 * 人日・人月で書いてある工数管理表を、人時に直す。見出しだけを変えると値の意味が変わるので、計画工数と実績工数の値も掛け直す。
 * 下にある推移の記録も、同じ単位の物は一緒に直す（直さないと、次の記録が別の表になり、グラフが途切れる）。
 * start は表の見出しの行（0 から）。返すのは、変わる行の番号と新しい中身
 */
export function toHours(lines: string[], start: number, rates: Pick<Rates, "monthDays" | "dayHours">): Map<number, string> {
  const out = new Map<number, string>();
  const evm = evmColumns(splitRow(lines[start] ?? ""));
  // 計画と実績で単位が違う表は、どちらが正しいか分からない
  if (!evm || evm.mixed || evm.unit === "人時") return out;
  const { unit } = evm;
  const times = daysIn(unit, rates) / daysIn("人時", rates);
  const convert = (at: number, cols: number[]) => {
    const edit = (i: number, change: (text: string) => string) => {
      const line = lines[i] ?? "";
      const cells = splitRow(line);
      const next = cols.reduce((l, c) => {
        const before = cellToText(cells[c] ?? "");
        const after = change(before);
        return after === before ? l : setCell(l, c, after);
      }, line);
      if (next !== line) out.set(i, next);
    };
    edit(at, (text) => headOf(text, unit));
    let i = at + 2;
    for (; /^\s*\|/.test(lines[i] ?? ""); i++) {
      edit(i, (text) => {
        const n = parseNum(text);
        return n && isEffort(n, unit) ? String(round2(n.value * times)) : text; // 読めない値は、そのまま残して知らせる
      });
    }
    return i;
  };
  const inFence = fenceScanner();
  for (let i = convert(start, [evm.plan, evm.actual]); i < lines.length; i++) {
    if (inFence(lines[i] ?? "") || !isTableRule(lines[i + 1] ?? "")) continue;
    const header = splitRow(lines[i] ?? "");
    // 次の工数管理表の下にある記録は、そちらの物
    if (evmColumns(header)) break;
    const col = recordColumns(header);
    if (col?.unit === unit) i = convert(i, Object.values(col.effort).filter((c) => c >= 0)) - 1;
    // Copilot の評価の表も、直さないと「評価の後に数字が変わった」ことになる
    const judged = judgeColumns(header);
    if (judged && header[judged.value]?.includes(unit)) {
      out.set(i, setCell(lines[i] ?? "", judged.value, headOf(header[judged.value] ?? "", unit)));
      for (let j = i + 2; /^\s*\|/.test(lines[j] ?? ""); j++) out.set(j, scaleJudged(lines[j] ?? "", header, times));
    }
  }
  return out;
}

/** 見出しの単位を人時に。書いていなければ足す */
function headOf(text: string, unit: Unit) {
  if (text.includes(unit)) return text.replace(unit, "人時");
  return /[(（]日[)）]/.test(text) ? text.replace(/([(（])日([)）])/, "$1人時$2") : `${text.trimEnd()}(人時)`;
}
