import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { choosePlace, forgetPlace, placeOf, type Branch, type Place } from "./places";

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
  /** The folder is a copy that the app made of this one. */
  readonly copy?: string | null;
  /** Its first message can go to another branch, or to a copy. */
  readonly choosable?: boolean;
  /** Another chat is at work right there. */
  readonly shared?: boolean;
}

export const nameOf = (folder: string) => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

/** Rust, asked for one of the agents. */
export type Call = <T>(command: string, args?: Exclude<InvokeArgs, ArrayBuffer | Uint8Array | number[]>) => Promise<T>;

export function createFolders(title: string, call: Call = invoke) {
  const chats = new Map<string, Where>();
  let open: string | null = null;
  let next = false;
  const listeners = new Set<() => void>();
  const tell = () => { for (const l of listeners) l(); };
  /** Whose first message is on its way: it no longer chooses. */
  const going = new Set<string>();
  /** Whose first message couldn't go there. */
  const refused = new Set<string>();
  const ask = async (chat: string, command: string, more: Record<string, string | boolean> = {}) => {
    try {
      chats.set(chat, await call<Where>(command, { id: chat, ...more }));
      tell();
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
    forget(chat: string) {
      chats.delete(chat);
      going.delete(chat);
      refused.delete(chat);
      forgetPlace(chat);
    },
    /** What its first message will go with, while it can be chosen. */
    placeOf: (chat: string) => placeOf(chat, chats.get(chat)),
    choose(chat: string, place: Place) {
      const where = chats.get(chat);
      if (!where) return;
      choosePlace(chat, where, place);
      // Another object: who shows it sees it is another.
      chats.set(chat, { ...where });
      tell();
    },
    branches: (chat: string) => call<readonly Branch[]>("list_branches", { id: chat }).catch((): readonly Branch[] => []),
    /** Its message goes now. Null: as the folder is. */
    use(chat: string): Place | null {
      const place = placeOf(chat, chats.get(chat));
      if (!place || (place.branch === undefined && !place.copy)) return null;
      going.add(chat);
      chats.set(chat, { ...chats.get(chat)! });
      tell();
      return place;
    },
    isGoing: (chat: string) => going.has(chat),
    /** It has begun or it couldn't: `failed`, because of where it was to work. */
    went(chat: string, failed: boolean) {
      if (failed) refused.add(chat);
      if (!going.delete(chat)) return;
      const where = chats.get(chat);
      if (where) chats.set(chat, { ...where });
      tell();
    },
    /** Once: its message goes back to the box. */
    takeRefused: (chat: string) => refused.delete(chat),
  };
}
export type Folders = ReturnType<typeof createFolders>;

export const useFolders = (folders: Folders, chat: string | null) => useSyncExternalStore(folders.listen, () => folders.of(chat));
