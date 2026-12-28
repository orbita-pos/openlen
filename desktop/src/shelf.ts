import { invoke } from "@tauri-apps/api/core";
import type { Call } from "./folders";

/** `shelf.rs`'s Old: a copy that is still there, also when no chat works in it. */
export interface Old {
  readonly id: string;
  readonly name: string;
  /** The person's folder that it is a copy of. */
  readonly of: string;
  readonly folder: string;
  readonly branch: string;
  readonly chats: readonly { readonly of: string; readonly id: string }[];
  readonly active: number;
  readonly size: number;
  /** All of it was counted. */
  readonly whole: boolean;
  /** Why it can't go. */
  readonly stays: "working" | "loose" | "locked" | null;
  readonly unsaved: boolean;
  /** The first ones, and how many there are. */
  readonly changes: readonly string[];
  readonly changed: number;
  readonly ignored: readonly string[];
  readonly all: number;
  /** Commits that are only on its branch, which stays. */
  readonly commits: number;
  readonly seen: string;
}

export const createShelf = (call: Call = invoke) => ({
  any: () => call<boolean | undefined>("any_copies").then((any) => any === true, () => false),
  /** Rejects when it couldn't be asked. */
  list: () => call<readonly Old[]>("list_copies"),
  /** `lose`: also with what isn't committed. Rejects with a code. */
  clear: (old: Old, lose: boolean) => call<void>("clear_copy", { id: old.id, seen: old.seen, lose }),
});
export type Shelf = ReturnType<typeof createShelf>;
