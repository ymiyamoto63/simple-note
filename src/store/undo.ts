import { errorText } from "../kit/errorText";
import { appToast } from "./state";

type UndoAction = {
  undo: () => void | Promise<void>;
  redo: () => void | Promise<void>;
};

const undoStack: UndoAction[] = [];
const redoStack: UndoAction[] = [];

export function recordUndo(action: UndoAction) {
  undoStack.push(action);
  redoStack.length = 0;
}

/** つながらない時など、できなかった操作はなくさずに残し、理由を知らせる */
async function attempt(fn: UndoAction["undo"]) {
  try {
    await fn();
    return true;
  } catch (e) {
    appToast(`できませんでした。${errorText(e)}`);
    return false;
  }
}

export async function undo() {
  const action = undoStack.pop();
  if (!action) return false;
  if (!(await attempt(action.undo))) return (undoStack.push(action), false);
  redoStack.push(action);
  return true;
}

export async function redo() {
  const action = redoStack.pop();
  if (!action) return false;
  if (!(await attempt(action.redo))) return (redoStack.push(action), false);
  undoStack.push(action);
  return true;
}
