import { toast } from "./toast";

/** ブラウザに、ファイルとして保存させる */
export function downloadBlob(blob: Blob, name: string) {
  // デモ版（Artifact の枠）ではダウンロードが禁止されている
  if (import.meta.env.VITE_DEMO === "1") return toast(`デモ版ではダウンロードできません（本番では ${name} が保存されます）`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  // 文書に入れてからでないと、ブラウザによってはファイル名が使われない
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
