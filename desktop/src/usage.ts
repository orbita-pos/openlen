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
  /** Of what is paid with them, in hundredths: Len. */
  readonly credits?: { readonly balance: number; readonly allotment: number };
}

/** What was read this long ago still holds. */
const FRESH = 60_000;

/** `whose`: the account that chat uses. What was read of one isn't shown for another. */
export function createUsage(ask: (chat: string | null) => Promise<Limits>, compacts = true, whose: (chat: string | null) => string | null = () => null) {
  const chats = new Map<string, Context>();
  /** What each turn of each chat has cost, in hundredths of a credit. */
  const costs = new Map<string, Map<string, number>>();
  let limits: Limits | null = null;
  let read = 0;
  let asking = false;
  let shown: string | null = null;
  let home: string | null = whose(null);
  /** Answers to what was asked before are dropped. */
  let round = 0;
  const listeners = new Set<() => void>();
  const tell = () => { for (const l of listeners) l(); };
  /** The chat on screen, or its account, may be another. */
  const settle = () => {
    const now = whose(shown);
    if (now === home) return;
    home = now;
    round++;
    [limits, read, asking] = [null, 0, false];
    tell();
  };
  return {
    /** Whether the agent takes «/compact». */
    compacts,
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    of: (chat: string | null) => (chat === null ? undefined : chats.get(chat)),
    set(chat: string, context: Context) { chats.set(chat, context); tell(); },
    /** What that turn has cost so far and, if it is known, what is left. */
    spend(chat: string, turn: string, cost: number, balance?: number) {
      costs.set(chat, (costs.get(chat) ?? new Map<string, number>()).set(turn, cost));
      if (balance !== undefined && limits?.credits) limits = { ...limits, credits: { ...limits.credits, balance } };
      tell();
    },
    spentIn: (chat: string | null) => [...(costs.get(chat ?? "")?.values() ?? [])].reduce((a, b) => a + b, 0),
    forget(chat: string) { chats.delete(chat); costs.delete(chat); },
    /** Null until it has been read, or when the agent doesn't say. */
    limits: () => limits,
    asking: () => asking,
    /** When the person looks: it takes the agent a few seconds. */
    look() {
      settle();
      if (asking || Date.now() - read < FRESH) return;
      asking = true;
      const mine = ++round;
      const still = (then: () => void) => () => { if (mine === round) then(); };
      tell();
      // Whatever goes wrong, there is only nothing to show.
      ask(shown).then((l) => still(() => { limits = l; read = Date.now(); })(), still(() => { limits = null; })).finally(still(() => { asking = false; tell(); }));
    },
    settle,
    open(chat: string) { shown = chat; settle(); },
    /** A turn has spent some, or the account may be another. */
    stale() { read = 0; },
  };
}
export type Usage = ReturnType<typeof createUsage>;

export const useContextOf = (usage: Usage, chat: string | null) => useSyncExternalStore(usage.listen, () => usage.of(chat));
export const useSpent = (usage: Usage, chat: string | null) => useSyncExternalStore(usage.listen, () => usage.spentIn(chat));
export const useLimits = (usage: Usage) => [useSyncExternalStore(usage.listen, usage.limits), useSyncExternalStore(usage.listen, usage.asking)] as const;
