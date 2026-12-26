import { Channel, invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import type { LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { Call } from "./folders";

export type Kind = LocalRuntime["kind"];
/** `family.rs`'s ChatRef. */
export interface ChatRef { readonly of: Kind; readonly id: string }

/** `family.rs`'s Card: a chat that an agent proposes under one of its answers. Nothing opens until it is pressed. */
export interface Card {
  readonly id: string;
  readonly from: ChatRef;
  readonly run: string;
  readonly title: string;
  readonly message: string;
  readonly background: string;
  readonly agent: Kind;
  /** Those that could do it. */
  readonly agents: readonly Kind[];
  readonly git: boolean;
  readonly made: number;
  readonly state: "waiting" | "opened" | "dismissed" | "expired";
  readonly child: ChatRef | null;
  /** Why it couldn't begin. */
  readonly trouble: string | null;
}
type News = { readonly kind: "card"; readonly card: Card } | { readonly kind: "send"; readonly id: string; readonly chat: ChatRef };
export interface Choice { readonly agent: Kind; readonly copy: boolean }

/** The chats that open others. Every rule is Rust's: this shows its cards, says what was pressed and passes on what is to be sent. */
export function createFamily(call: Call = invoke) {
  let cards: ReadonlyMap<string, Card> = new Map();
  const listeners = new Set<() => void>();
  /** What came before anybody listened. */
  let early: { id: string; chat: ChatRef }[] = [];
  let onSend: ((id: string, chat: ChatRef) => void) | null = null;
  const put = (card: Card) => {
    cards = new Map(cards).set(card.id, card);
    for (const listener of listeners) listener();
  };
  const news = new Channel<News>();
  news.onmessage = (one) => {
    if (one.kind === "card") return put(one.card);
    if (onSend) onSend(one.id, one.chat);
    else early.push(one);
  };
  // Without it no chat opens others: the conversations go on.
  void call("watch_family", { news }).catch(() => {});
  return {
    cards: () => cards,
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    /** Hears which chat has to go on, and with what. Returns how to stop. */
    sends(listener: (id: string, chat: ChatRef) => void) {
      onSend = listener;
      const were = early;
      early = [];
      for (const { id, chat } of were) listener(id, chat);
      return () => { if (onSend === listener) onSend = null; };
    },
    /** Rejects with a code. */
    async press(id: string, open: boolean, choice?: Choice) {
      put(await call<Card>("press_card", { id, open, ...choice }));
    },
  };
}
export type Family = ReturnType<typeof createFamily>;

export const useCards = (family: Family) => useSyncExternalStore(family.listen, family.cards);
