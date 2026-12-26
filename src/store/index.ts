/**
 * ローカル優先のストア。画面・機能からはここだけを読む（中の分け方は外に見せない）。
 * - 全ページをメモリに持ち、画面はここから同期的に描く（遷移・検索で待たない）
 * - 変更は即メモリと IndexedDB に入れ、outbox に積んで少し止まったらサーバーへ送る（send.ts）
 * - 他の人の変更は、サーバーからの「変わった」の合図か定期確認で、サーバーの差分を取りに行く（pull.ts）
 */
export { type Notice, state, subscribe, getTick, getWorkspaceTick, getReferenceTick, hasUnsent, notify, subscribePage } from "./state";
export { recordUndo, undo, redo } from "./undo";
export { keepUndoState, storeUndoStates, undoStateOf } from "./undoStates";
export { pins, hiddenTotals, isWatched, setWatched, watchedWs, watchWs, markMine, touchRecent, loadToggles, saveToggles } from "./mine";
export { isCall, markNoticesRead, unreadCount } from "./notices";
export { setViewing, takeSeen } from "./seen";
export { watchPresence, pingEditing, editorsOf } from "./presence";
export { saveNow, unsavedPages, retrySave, settleConflict } from "./send";
export { pull } from "./pull";
export { deletePage, restorePage, listTrash, purgePage } from "./trash";
export { checkTask, people, createPage, copyPages, moveHeadings, movePages, resetOrder, editPage, reviseBody, replaceInPage, restoreFromHistory } from "./pages";
export { workspaces, addWorkspace, renameWorkspace, moveWorkspace, resetWorkspaceOrder, deleteWorkspace } from "./workspaces";
export { notebooks, currentNotebook, showNotebook, setNotebook, putInNotebook } from "./notebooks";
export { backlinksOf, mentionsOf } from "./links";
export { TEMPLATE_FOLDER } from "../../shared/tasks";
export { templates, fillTemplate } from "./templates";
export { pageFiles, removeFile, uploadFile } from "./files";
export { pastBody } from "./pastBody";
export { serverStatus, sendError, listVersions, versionContent } from "./server";
export { signIn, register, signOut, saveProfile, saveAvatar, changePassword, members } from "./account";
export { boot } from "./boot";
