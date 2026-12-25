import type { Call } from "./folders";

/** `branches.rs`'s Left: what deleting the copy a chat works in would come to. */
export interface Left {
  readonly folder: string;
  readonly branch: string;
  /** Why it stays. Null: it can go. */
  readonly stays: "changes" | "used" | "locked" | null;
  /** What git doesn't keep, the first ones, and how many there are. */
  readonly ignored: readonly string[];
  readonly all: number;
}

/** Whether each chat's copy goes with it. Only what the person ticks. */
export function createCopies(call: Call) {
  const ticked = new Set<string>();
  const why = new Map<string, string>();
  const listeners = new Set<() => void>();
  const tell = () => { for (const l of listeners) l(); };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    read: (chat: string) => call<Left | null | undefined>("read_copy", { id: chat }).catch(() => null),
    goes: (chat: string) => ticked.has(chat),
    tick(chat: string, goes: boolean) {
      if (goes) ticked.add(chat);
      else ticked.delete(chat);
      why.delete(chat);
      tell();
    },
    failed(chat: string, code: unknown) {
      if (!ticked.has(chat) || typeof code !== "string") return;
      why.set(chat, code);
      tell();
    },
    whyNot: (chat: string) => why.get(chat),
    forget(chat: string) {
      ticked.delete(chat);
      why.delete(chat);
    },
  };
}
export type Copies = ReturnType<typeof createCopies>;
