import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";

/** `runs.rs`'s Where: the folders a conversation works in. */
export interface Where {
  readonly folder: string;
  /** The app's own: nobody has chosen another. */
  readonly own: boolean;
  /** The git branch it is on, or the commit. */
  readonly branch?: string | null;
  readonly more: readonly string[];
  /** The first one no longer moves. */
  readonly begun: boolean;
}

export const nameOf = (folder: string) => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

/** Rust, asked for one of the agents. */
export type Call = <T>(command: string, args?: Exclude<InvokeArgs, ArrayBuffer | Uint8Array | number[]>) => Promise<T>;

export function createFolders(title: string, call: Call = invoke) {
  const chats = new Map<string, Where>();
  let open: string | null = null;
  let next = false;
  const listeners = new Set<() => void>();
  const ask = async (chat: string, command: string, more: Record<string, string | boolean> = {}) => {
    try {
      chats.set(chat, await call<Where>(command, { id: chat, ...more }));
      for (const l of listeners) l();
    } catch { /* What was shown stays. */ }
  };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    of: (chat: string | null) => (chat === null ? undefined : chats.get(chat)),
    /** The conversation on screen. */
    shown: () => open,
    open(chat: string) {
      open = chat;
      const choose = next;
      next = false;
      void ask(chat, "read_folders").then(() => { if (choose) void ask(chat, "pick_folder", { title, instead: true }); });
    },
    /** The next conversation begins by choosing its folder. */
    pickNext: () => { next = true; },
    /** Another one to work in, while it hasn't begun. */
    change: (chat: string) => ask(chat, "pick_folder", { title, instead: true }),
    /** A message may have fixed where it works. */
    look: () => void (open !== null && ask(open, "read_folders")),
    pick: (chat: string) => ask(chat, "pick_folder", { title }),
    leave: (chat: string, folder: string) => ask(chat, "leave_folder", { folder }),
    forget: (chat: string) => void chats.delete(chat),
  };
}
export type Folders = ReturnType<typeof createFolders>;

export const useFolders = (folders: Folders, chat: string | null) => useSyncExternalStore(folders.listen, () => folders.of(chat));
