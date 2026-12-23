import { useSyncExternalStore } from "react";
import type { LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { Call } from "./folders";

/** `history.rs`'s Review: the conversation whose changes this one reviews. */
export interface Review {
  readonly of: LocalRuntime["kind"];
  readonly id: string;
  readonly title: string;
}

/** Which conversations only review what another changed, and whether they have been sent. */
export function createReviews(call: Call) {
  const chats = new Map<string, Review | null>();
  /** Prepared here and not sent yet. */
  const waiting = new Set<string>();
  const listeners = new Set<() => void>();
  const tell = () => { for (const l of listeners) l(); };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    of: (chat: string | null): Review | null => (chat === null ? null : chats.get(chat) ?? null),
    waits: (chat: string | null) => chat !== null && waiting.has(chat),
    prepared(chat: string, review: Review) { chats.set(chat, review); waiting.add(chat); tell(); },
    /** The conversation on screen: what was kept of it, once. */
    open(chat: string) {
      if (chats.has(chat)) return;
      chats.set(chat, null);
      call<Review | null | undefined>("read_review", { id: chat }).then((review) => {
        if (!review || chats.get(chat)) return;
        chats.set(chat, review);
        tell();
      }, () => void (chats.get(chat) === null && chats.delete(chat)));
    },
    sent(chat: string) { if (waiting.delete(chat)) tell(); },
    forget(chat: string) { waiting.delete(chat); if (chats.delete(chat)) tell(); },
  };
}
export type Reviews = ReturnType<typeof createReviews>;

const still = () => () => {};
export const useReview = (reviews: Reviews | undefined, chat: string | null) => useSyncExternalStore(reviews?.listen ?? still, () => reviews?.of(chat) ?? null);
export const useWaits = (reviews: Reviews | undefined, chat: string | null) => useSyncExternalStore(reviews?.listen ?? still, () => reviews?.waits(chat) ?? false);
