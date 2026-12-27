import type { LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { Call } from "./folders";

/** `returns.rs`'s, as Rust says them. */
export type Stay = "changed" | "secret" | "big" | "noCopy" | "ignored" | "outside";
export interface PlanFile { readonly path: string; readonly gone: boolean; readonly stays: Stay | null }
export interface Plan { readonly files: readonly PlanFile[]; readonly cant: string | null }
export interface Returned { readonly done: readonly string[]; readonly left: readonly string[] }

/** What a chat that goes on from before a message has to say. */
export interface Rewound {
  readonly kind: LocalRuntime["kind"];
  /** How it knows what came before: by itself, by reading it, or there was nothing. */
  readonly knows: "itself" | "reads" | "nothing";
  /** Files of that message that only their names are left of. */
  readonly lost: readonly string[];
}
/** Files that went back, which can be undone. */
export interface Back { readonly to: string; readonly files: Returned; /** After asking for it, those that couldn't. */ readonly stuck?: readonly string[] }

/** The chats that went back, while the window is open. */
export function createRewinds(call: Call) {
  const fresh = new Map<string, Rewound>();
  /** By the chat they were of, and by the one that goes on. */
  const backs = new Map<string, Back>();
  const listeners = new Set<() => void>();
  const tell = () => { for (const l of listeners) l(); };
  const settle = (back: Back, next: Back | null) => {
    for (const [chat, b] of [...backs]) if (b.to === back.to) { if (next) backs.set(chat, next); else backs.delete(chat); }
    tell();
  };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    of: (chat: string | null) => (chat === null ? null : fresh.get(chat) ?? null),
    back: (chat: string | null) => (chat === null ? null : backs.get(chat) ?? null),
    plan: (id: string, turn: string) => call<Plan>("plan_return", { id, turn }),
    prepared(chat: string, its: Rewound) { fresh.set(chat, its); tell(); },
    /** Those files, as they were before that message. Rejects with a code, and then none was touched. */
    async give(id: string, turn: string, to: string, files: readonly string[]) {
      const done = await call<Returned>("return_files", { id, turn, to, files });
      const back = { to, files: done };
      backs.set(id, back);
      backs.set(to, back);
      tell();
    },
    async undo(chat: string) {
      const back = backs.get(chat);
      if (!back) return;
      const { left } = await call<Returned>("undo_return", { id: back.to });
      settle(back, left.length > 0 ? { ...back, stuck: left } : null);
    },
    /** It has been read. */
    close(chat: string) { const back = backs.get(chat); if (back) settle(back, null); },
    /** From here on its agent works on them as they are. */
    sent(chat: string) {
      const back = backs.get(chat);
      if (fresh.delete(chat) && !back) tell();
      if (back) settle(back, null);
    },
    forget(chat: string) { fresh.delete(chat); if (backs.delete(chat)) tell(); },
  };
}
export type Rewinds = ReturnType<typeof createRewinds>;
