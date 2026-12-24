import { errorText } from "../../kit/errorText";
import { flashWorkspace } from "../../kit/feel";
import { importFiles } from "./importFiles";
import { bare } from "./domain/importMd";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";

/** Markdown のファイルをページにして、結果を知らせる。1ページだけならそのまま開く */
export async function importNotes(files: File[], into: string | null) {
  try {
    if (files.some((f) => f.size > 1_000_000)) toast("取り込んでいます…");
    const { pages, skipped, undo } = await importFiles(files, into);
    const left = skipped.length ? `。取り込めなかったファイルが${skipped.length}件あります（${skipped.slice(0, 3).map((p) => bare(p.slice(p.lastIndexOf("/") + 1))).join("、")}${skipped.length > 3 ? " など" : ""}）` : "";
    const [first] = pages;
    if (!first) return toast(`取り込める Markdown がありませんでした${left}`);
    if (pages.length === 1) navigate(`/p/${first.id}`);
    else flashWorkspace(into ?? first.folder);
    toast(
      `${pages.length}ページを取り込みました${left}`,
      { label: "取り消す", run: () => void undo().then(() => pages.length === 1 && navigate("/", true)) },
      left ? 12_000 : 8000,
    );
  } catch (e) {
    toast(`取り込めませんでした。${errorText(e)}`);
  }
}

/** ファイルを選んで取り込む */
export function pickNotes(into: string | null) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = ".md,.markdown,.txt,.zip";
  input.onchange = () => input.files?.length && void importNotes([...input.files], into);
  input.click();
}
