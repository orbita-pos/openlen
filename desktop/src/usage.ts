import { useSyncExternalStore } from "react";

/** `history.rs`'s Context: what the conversation takes of what the model can keep in mind, in tokens. */
export interface Context { readonly used: number; readonly size: number }

/** `limits.rs`'s Limits: how much of the person's plan is used. */
export interface Limits {
  readonly plan: string | null;
  readonly limits: readonly {
    readonly minutes: number;
    /** Only for these models; null, for all. */
    readonly of: string | null;
    readonly used: number;
    /** A date, or seconds since 1970. */
    readonly resets: string | number | null;
  }[];
}

/** What was read this long ago still holds. */
const FRESH = 60_000;

export function createUsage(ask: () => Promise<Limits>, compacts = true) {
  const chats = new Map<string, Context>();
  let limits: Limits | null = null;
  let read = 0;
  let asking = false;
  const listeners = new Set<() => void>();
  const tell = () => { for (const l of listeners) l(); };
  return {
    /** Whether the agent takes «/compact». */
    compacts,
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    of: (chat: string | null) => (chat === null ? undefined : chats.get(chat)),
    set(chat: string, context: Context) { chats.set(chat, context); tell(); },
    forget: (chat: string) => void chats.delete(chat),
    /** Null until it has been read, or when the agent doesn't say. */
    limits: () => limits,
    asking: () => asking,
    /** When the person looks: it takes the agent a few seconds. */
    look() {
      if (asking || Date.now() - read < FRESH) return;
      asking = true;
      tell();
      // Whatever goes wrong, there is only nothing to show.
      ask().then((l) => { limits = l; read = Date.now(); }, () => { limits = null; }).finally(() => { asking = false; tell(); });
    },
    /** A turn has spent some, or the account may be another. */
    stale() { read = 0; },
  };
}
export type Usage = ReturnType<typeof createUsage>;

export const useContextOf = (usage: Usage, chat: string | null) => useSyncExternalStore(usage.listen, () => usage.of(chat));
export const useLimits = (usage: Usage) => [useSyncExternalStore(usage.listen, usage.limits), useSyncExternalStore(usage.listen, usage.asking)] as const;
