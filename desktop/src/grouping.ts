import { useMemo, useSyncExternalStore } from "react";
import type { RowGroups } from "@/components/workspace-v2/chat/chat-sessions-list";
import type { ChatSessionView } from "@/components/workspace-v2/chat/use-chat-sessions";
import { nameOf } from "./folders";

export type By = "folder" | "day";
interface Kept { readonly by: By; readonly closed: readonly string[] }

const KEY = "len:chats-by";
const NONE = "";
const listeners = new Set<() => void>();
/** Where nothing can be kept, for as long as the window is open. */
let unkept: string | null = null;

const raw = () => { try { return localStorage.getItem(KEY) ?? unkept; } catch { return unkept; } };
function parse(text: string | null): Kept {
  try {
    const kept = JSON.parse(text ?? "") as { by?: unknown; closed?: unknown };
    return { by: kept.by === "day" ? "day" : "folder", closed: Array.isArray(kept.closed) ? kept.closed.filter((k) => typeof k === "string") : [] };
  } catch {
    return { by: "folder", closed: [] };
  }
}
function keep(next: Partial<Kept>) {
  const text = JSON.stringify({ ...parse(raw()), ...next });
  try { localStorage.setItem(KEY, text); } catch { unkept = text; }
  for (const listener of listeners) listener();
}
const listen = (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); };

/** How the person wants the list, and which folders they folded. Every view's side has the same. */
export function useGrouping() {
  const text = useSyncExternalStore(listen, raw);
  return useMemo(() => {
    const { by, closed } = parse(text);
    return {
      by,
      choose: (to: By) => keep({ by: to }),
      isClosed: (key: string) => closed.includes(key),
      toggle: (key: string) => keep({ closed: closed.includes(key) ? closed.filter((k) => k !== key) : [...closed, key] }),
    };
  }, [text]);
}

const parts = (folder: string) => folder.split(/[\\/]/).filter(Boolean);
/** Windows writes the same folder in more than one way; elsewhere two that differ in case are two. */
const keyOf = (folder: string) => {
  const key = parts(folder).join("/");
  return /^[a-z]:|^\\\\/i.test(folder) ? key.toLowerCase() : `/${key}`;
};

/** The chats under the folder each works in. Two of the same name say what they are in. */
export function byFolder(sessions: readonly ChatSessionView[], none: string, folds: Pick<RowGroups, "isClosed" | "toggle">): RowGroups {
  const called = new Map<string, Set<string>>();
  for (const { folder } of sessions) {
    if (!folder) continue;
    const name = nameOf(folder).toLowerCase();
    called.set(name, (called.get(name) ?? new Set()).add(keyOf(folder)));
  }
  return {
    ...folds,
    of({ folder }) {
      if (!folder) return { key: NONE, name: none };
      const name = nameOf(folder);
      const within = parts(folder).at(-2);
      return { key: keyOf(folder), name: called.get(name.toLowerCase())!.size > 1 && within ? `${name} · ${within}` : name, title: folder };
    },
  };
}
