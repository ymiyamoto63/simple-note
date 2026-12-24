import { remote } from "./connection";
import { state } from "./state";

export function watchPresence(pageId: string, editing: () => boolean) {
  remote?.live.presence(pageId, editing());
  const t = setInterval(() => remote?.live.presence(pageId, editing()), 20_000);
  return () => clearInterval(t);
}

export function pingEditing(pageId: string) {
  remote?.live.presence(pageId, true);
}

export function editorsOf(pageId: string) {
  const now = Date.now();
  return (state.presence.get(pageId) ?? []).filter((p) => now - p.at < 60_000 && p.name !== state.me);
}
