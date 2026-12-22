import { useSyncExternalStore } from "react";
import { diffDeFichero, type TrozoDelDiff } from "@/lib/workspace-v2/diff-de-ficheros";

/** `history.rs`'s Edit: one place of a file that a step changed. */
export interface Edit {
  readonly path: string;
  /** Where it starts now. */
  readonly line: number | null;
  /** Null: the file is new. */
  readonly old: string | null;
  readonly new: string;
  /** Too long to keep: only that it changed. */
  readonly long: boolean;
}
export interface Change { readonly id: string; readonly edits: readonly Edit[] }

export interface Place {
  readonly added: number;
  readonly removed: number;
  readonly parts: readonly TrozoDelDiff[];
  readonly line: number | null;
  readonly long: boolean;
}
export interface ChangedFile {
  readonly path: string;
  readonly name: string;
  readonly folder: string;
  readonly isNew: boolean;
  readonly added: number;
  readonly removed: number;
  /** In the order they were made. */
  readonly places: readonly Place[];
}

const NONE: readonly ChangedFile[] = [];
// Windows says the same file with either slash and any case.
const same = (path: string) => path.replaceAll("\\", "/").toLowerCase();

/** One entry per file, the last one changed first. */
export function filesOf(changes: Iterable<Change>): readonly ChangedFile[] {
  const files = new Map<string, Edit[]>();
  for (const { edits } of changes) {
    for (const edit of edits) {
      const key = same(edit.path);
      const all = files.get(key) ?? [];
      files.delete(key);
      files.set(key, [...all, edit]);
    }
  }
  return [...files.values()].reverse().map((edits) => {
    const path = edits[0]!.path.replaceAll("\\", "/");
    const cut = path.lastIndexOf("/");
    const places = edits.map((e): Place => {
      const { anadidas, quitadas, trozos } = diffDeFichero(e.old, e.new);
      return { added: anadidas, removed: quitadas, parts: trozos, line: e.line, long: e.long };
    });
    const sum = (of: "added" | "removed") => places.reduce((n, p) => n + p[of], 0);
    return { path, name: path.slice(cut + 1), folder: path.slice(0, Math.max(cut, 0)), isNew: edits[0]!.old === null && !edits[0]!.long, added: sum("added"), removed: sum("removed"), places };
  });
}

/** What Claude has changed in each conversation, and which one is on screen. */
export function createChanges() {
  const chats = new Map<string, Map<string, Change>>();
  let open: string | null = null;
  let shown = NONE;
  const listeners = new Set<() => void>();
  const look = () => {
    const mine = open === null ? undefined : chats.get(open);
    shown = mine && mine.size > 0 ? filesOf(mine.values()) : NONE;
    for (const l of listeners) l();
  };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    files: () => shown,
    open(chat: string) {
      if (chat === open) return;
      open = chat;
      look();
    },
    /** Each one takes the place of what was said before of that step. */
    add(chat: string, changes: readonly Change[]) {
      if (changes.length === 0) return;
      const mine = chats.get(chat) ?? new Map<string, Change>();
      chats.set(chat, mine);
      for (const change of changes) mine.set(change.id, change);
      if (chat === open) look();
    },
    forget(chat: string) {
      if (chats.delete(chat) && chat === open) look();
    },
  };
}
export type Changes = ReturnType<typeof createChanges>;

const still = () => () => {};
const none = () => NONE;
export const useChanges = (changes: Changes | undefined) => useSyncExternalStore(changes?.listen ?? still, changes?.files ?? none);
