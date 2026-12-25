"use client";
// THE CARDS OF THE CHATS LEN PROPOSED OR OPENED (spec local 2026-12-24-chats-hijos): one store per page, outside React like
// `toolCardsLive`, fed by the stream's `chat_proposal` and by GET /api/chat-proposals (on load and when a turn ends).
import { useEffect, useRef, useSyncExternalStore } from "react";

import { chatProposalFrom, type ChatProposalVerb, type ChatProposalView } from "@/lib/agent-chats/children/types";

let cards: ReadonlyMap<string, ChatProposalView> = new Map();
const listeners = new Set<() => void>();

function put(next: readonly ChatProposalView[]): void {
  if (next.length === 0) return;
  const m = new Map(cards);
  for (const c of next) m.set(c.id, c);
  cards = m;
  for (const l of listeners) l();
}

export const chatProposalsLive = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  snapshot: (): ReadonlyMap<string, ChatProposalView> => cards,
  event(v: unknown): void {
    const c = chatProposalFrom(v);
    if (c) put([c]);
  },
  /** For tests. */
  forget(): void {
    cards = new Map();
    for (const l of listeners) l();
  },
};

async function load(chatId: string): Promise<void> {
  try {
    const res = await fetch(`/api/chat-proposals?chat=${encodeURIComponent(chatId)}`, { cache: "no-store" });
    if (!res.ok) return;
    const body = (await res.json()) as { proposals?: unknown };
    if (Array.isArray(body.proposals)) put(body.proposals.flatMap((v) => chatProposalFrom(v) ?? []));
  } catch {
    // The next look reads again.
  }
}

/** Keeps the open chat's cards; `onOpened` when one of them opened a chat, so the list shows it. */
export function useChatProposals(chatId: string | null, busy: boolean, onOpened: () => void): void {
  useEffect(() => {
    if (chatId && !busy) void load(chatId);
  }, [chatId, busy]);
  const opened = useSyncExternalStore(
    chatProposalsLive.subscribe,
    () => [...cards.values()].filter((c) => c.chatId === chatId && c.openedChatId).length,
    () => 0,
  );
  const told = useRef(onOpened);
  told.current = onOpened;
  useEffect(() => {
    if (opened > 0) told.current();
  }, [opened]);
}

export type ProposalPress = { readonly ok: true } | { readonly ok: false; readonly error: string };

export async function pressChatProposal(id: string, verb: ChatProposalVerb, locale: string): Promise<ProposalPress> {
  try {
    const res = await fetch(`/api/chat-proposals/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ verb, locale }),
    });
    const body = (await res.json().catch(() => ({}))) as { proposal?: unknown; error?: unknown };
    const card = chatProposalFrom(body.proposal);
    if (card) put([card]);
    // Pressed already, here or in another tab: the card shows how it ended.
    if (res.ok || (body.error === "already_settled" && card)) return { ok: true };
    return { ok: false, error: typeof body.error === "string" ? body.error : `http_${res.status}` };
  } catch {
    return { ok: false, error: "network" };
  }
}
