import { useEffect, useState } from "preact/hooks";

// エディタ（CodeMirror）は別チャンク。起動と同時に読み始め、アプリの枠と一覧は待たずに描く
const editorP = import("../../editor");
export type EditorMod = Awaited<typeof editorP>;
let editorMod: EditorMod | null = null;
editorP.then(
  (m) => (editorMod = m),
  () => {}, // 失敗は useEditor が画面に出す
);

/** エディタの部品。読み込めるまでは null。読み込めない時は、真っ白のままにせずエラーの画面（Crash）に任せる */
export function useEditor(): EditorMod | null {
  const [mod, setMod] = useState<EditorMod | null>(editorMod);
  const [error, setError] = useState<unknown>(null);
  if (error) throw error;
  useEffect(() => {
    if (!mod) editorP.then(setMod, (e) => setError(e));
  }, []);
  return mod;
}
