import { remote } from "./connection";
import { state } from "./state";

let lastPresence: { id: string; editing: () => boolean } | null = null;

export function watchPresence(pageId: string, editing: () => boolean) {
  lastPresence = { id: pageId, editing };
  remote?.relay?.presence(pageId, editing());
  const t = setInterval(() => remote?.relay?.presence(pageId, editing()), 20_000);
  return () => {
    clearInterval(t);
    if (lastPresence?.id === pageId) lastPresence = null;
  };
}

export function pingEditing(pageId: string) {
  remote?.relay?.presence(pageId, true);
}

export function editorsOf(pageId: string) {
  const now = Date.now();
  return (state.presence.get(pageId) ?? []).filter((p) => now - p.at < 60_000 && p.email !== state.me);
}
