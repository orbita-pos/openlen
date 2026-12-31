"use client";

/**
 * CLIENT STATE FOR `/btw` SIDE QUESTIONS.
 *
 * Keyed per chat (`${projectId}:${conversationId ?? "default"}`) in a module store so:
 *   1. Closing the panel preserves an unsent draft and attached quotes.
 *   2. Closing the panel while an answer is streaming hands the in-flight request on
 *      so it settles into `exchanges`, and reopening `/btw` adopts it live.
 *   3. Stopping (`abort()`) cancels only the side question, never Len's running turn.
 */
import { useCallback, useSyncExternalStore } from "react";

import {
  MAX_QUOTES,
  formatQuotedText,
  normalizeQuoteSnippet,
  type SideQuestionExchange,
} from "@/lib/agent/side-question";

export interface SideQuoteItem {
  readonly id: number;
  readonly text: string;
}

export interface SideQuestionSlotState {
  readonly open: boolean;
  readonly draft: string;
  readonly quotes: readonly SideQuoteItem[];
  readonly exchanges: readonly SideQuestionExchange[];
  readonly inFlight: {
    readonly question: string;
    readonly streamingText: string;
  } | null;
  readonly error: string | null;
  readonly forking: boolean;
}

const EMPTY_SLOT: SideQuestionSlotState = {
  open: false,
  draft: "",
  quotes: [],
  exchanges: [],
  inFlight: null,
  error: null,
  forking: false,
};

interface InternalSlot {
  state: SideQuestionSlotState;
  abort: AbortController | null;
}

const slots = new Map<string, InternalSlot>();
const listeners = new Set<() => void>();
let nextQuoteId = 0;

function emit(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore listener errors */
    }
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function getSlot(key: string): SideQuestionSlotState {
  return slots.get(key)?.state ?? EMPTY_SLOT;
}

function mutate(key: string, updater: (prev: SideQuestionSlotState) => SideQuestionSlotState): void {
  const existing = slots.get(key) ?? { state: EMPTY_SLOT, abort: null };
  const next = updater(existing.state);
  slots.set(key, { ...existing, state: next });
  emit();
}

function parseSseFrames(buffer: string): { frames: { event: string; data: string }[]; rest: string } {
  const frames: { event: string; data: string }[] = [];
  let idx = buffer.indexOf("\n\n");
  let start = 0;
  while (idx !== -1) {
    const raw = buffer.slice(start, idx);
    let event = "message";
    const dataLines: string[] = [];
    for (const line of raw.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) frames.push({ event, data: dataLines.join("\n") });
    start = idx + 2;
    idx = buffer.indexOf("\n\n", start);
  }
  return { frames, rest: buffer.slice(start) };
}

export function resetSideQuestionStoreForTests(): void {
  for (const s of slots.values()) s.abort?.abort();
  slots.clear();
  emit();
}

export function useSideQuestion(opts: {
  readonly projectId: string;
  readonly conversationId: string | null;
  readonly assistantId?: string;
  readonly page: string | null;
  readonly effort: string;
  readonly mode: string;
  readonly onAdoptConversation?: (id: string) => void;
  readonly onOpenForkedChat?: (id: string) => Promise<void>;
}) {
  const slotKey = `${opts.projectId}:${opts.assistantId ?? "len"}:${opts.conversationId ?? "default"}`;
  const state = useSyncExternalStore(
    subscribe,
    () => getSlot(slotKey),
    () => EMPTY_SLOT,
  );

  const openPanel = useCallback(
    (initialQuotes?: readonly string[]) => {
      mutate(slotKey, (prev) => {
        const added: SideQuoteItem[] = (initialQuotes ?? [])
          .map((q) => normalizeQuoteSnippet(q))
          .filter((q): q is string => q !== null)
          .map((text) => ({ id: ++nextQuoteId, text }));
        const merged = [...prev.quotes, ...added].slice(-MAX_QUOTES);
        return { ...prev, open: true, quotes: merged, error: null };
      });
    },
    [slotKey],
  );

  const closePanel = useCallback(() => {
    // Leaves `draft`, `quotes`, `exchanges`, and any `inFlight` request intact.
    mutate(slotKey, (prev) => (prev.open ? { ...prev, open: false } : prev));
  }, [slotKey]);

  const setDraft = useCallback(
    (draft: string) => {
      mutate(slotKey, (prev) => ({ ...prev, draft }));
    },
    [slotKey],
  );

  const removeQuote = useCallback(
    (id: number) => {
      mutate(slotKey, (prev) => ({ ...prev, quotes: prev.quotes.filter((q) => q.id !== id) }));
    },
    [slotKey],
  );

  const clearHistory = useCallback(() => {
    mutate(slotKey, (prev) => ({ ...prev, exchanges: [], error: null }));
  }, [slotKey]);

  const stop = useCallback(() => {
    const entry = slots.get(slotKey);
    entry?.abort?.abort();
    if (entry) entry.abort = null;
    mutate(slotKey, (prev) => ({ ...prev, inFlight: null }));
  }, [slotKey]);

  const ask = useCallback(
    async (explicitQuestion?: string, extraQuotes?: readonly string[]) => {
      const current = getSlot(slotKey);
      if (current.inFlight) return;
      const rawBody = explicitQuestion !== undefined ? explicitQuestion : current.draft;
      const quoteList = [
        ...current.quotes.map((q) => q.text),
        ...(extraQuotes ?? []),
      ];
      const fullQuestion = formatQuotedText(quoteList, rawBody);
      if (!fullQuestion.trim()) return;

      const historySnapshot = current.exchanges;
      const controller = new AbortController();
      const existing = slots.get(slotKey) ?? { state: EMPTY_SLOT, abort: null };
      slots.set(slotKey, {
        abort: controller,
        state: {
          ...existing.state,
          open: true,
          draft: explicitQuestion !== undefined ? existing.state.draft : "",
          quotes: [],
          error: null,
          inFlight: { question: fullQuestion, streamingText: "" },
        },
      });
      emit();

      let activeKey = slotKey;
      try {
        const idioma = typeof document !== "undefined" ? document.documentElement.lang || undefined : undefined;
        const zonaHoraria =
          typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || undefined : undefined;
        const res = await fetch("/api/agent/side-question", {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            projectId: opts.projectId,
            ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
            ...(opts.assistantId ? { assistantId: opts.assistantId } : {}),
            page: opts.page,
            question: fullQuestion,
            ...(historySnapshot.length > 0 ? { history: historySnapshot } : {}),
            esfuerzo: opts.effort,
            mode: opts.mode,
            ...(idioma ? { idioma } : {}),
            ...(zonaHoraria ? { zonaHoraria } : {}),
          }),
        });

        if (!res.ok || !res.body) {
          const errJson = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
          mutate(activeKey, (prev) => ({
            ...prev,
            inFlight: null,
            // The free Len's reasons travel as their code: the panel has their words in every language.
            error: errJson?.code?.startsWith("free_") ? errJson.code : errJson?.error || `HTTP ${res.status}`,
          }));
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamed = "";
        let settled = false;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { frames, rest } = parseSseFrames(buffer);
          buffer = rest;
          for (const frame of frames) {
            let payload: Record<string, unknown> = {};
            try {
              payload = JSON.parse(frame.data) as Record<string, unknown>;
            } catch {
              continue;
            }
            if (frame.event === "started" && typeof payload.conversationId === "string") {
              if (!opts.conversationId && opts.onAdoptConversation) {
                const adoptedId = payload.conversationId;
                const nextKey = `${opts.projectId}:${opts.assistantId ?? "len"}:${adoptedId}`;
                if (nextKey !== activeKey && !slots.has(nextKey)) {
                  const moved = slots.get(activeKey);
                  if (moved) {
                    slots.delete(activeKey);
                    slots.set(nextKey, moved);
                    activeKey = nextKey;
                  }
                }
                opts.onAdoptConversation(adoptedId);
              }
            } else if (frame.event === "text" && typeof payload.delta === "string") {
              streamed += payload.delta;
              const latest = streamed;
              mutate(activeKey, (prev) =>
                prev.inFlight
                  ? { ...prev, inFlight: { ...prev.inFlight, streamingText: latest } }
                  : prev,
              );
            } else if (frame.event === "error") {
              settled = true;
              const msg = typeof payload.message === "string" ? payload.message : "Couldn't get a response";
              mutate(activeKey, (prev) => ({ ...prev, inFlight: null, error: msg }));
            } else if (frame.event === "done") {
              settled = true;
              const finalResponse =
                typeof payload.response === "string" && payload.response.trim()
                  ? payload.response.trim()
                  : streamed.trim();
              mutate(activeKey, (prev) => ({
                ...prev,
                inFlight: null,
                ...(finalResponse
                  ? { exchanges: [...prev.exchanges, { question: fullQuestion, response: finalResponse }] }
                  : { error: "No response received" }),
              }));
            }
          }
        }

        if (!settled && !controller.signal.aborted) {
          const finalResponse = streamed.trim();
          mutate(activeKey, (prev) => ({
            ...prev,
            inFlight: null,
            ...(finalResponse
              ? { exchanges: [...prev.exchanges, { question: fullQuestion, response: finalResponse }] }
              : { error: "No response received" }),
          }));
        }
      } catch (err) {
        if (controller.signal.aborted) {
          mutate(activeKey, (prev) => ({ ...prev, inFlight: null }));
          return;
        }
        mutate(activeKey, (prev) => ({
          ...prev,
          inFlight: null,
          error: err instanceof Error ? err.message : "Couldn't get a response",
        }));
      } finally {
        const entry = slots.get(activeKey);
        if (entry?.abort === controller) entry.abort = null;
      }
    },
    [opts, slotKey],
  );

  const forkToChat = useCallback(async () => {
    const current = getSlot(slotKey);
    if (current.forking || current.inFlight || current.exchanges.length === 0) return;
    mutate(slotKey, (prev) => ({ ...prev, forking: true, error: null }));
    try {
      const res = await fetch("/api/chats/fork", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(opts.assistantId ? { assistantId: opts.assistantId } : { projectId: opts.projectId }),
          sourceConversationId: opts.conversationId,
          page: opts.page,
          exchanges: current.exchanges,
        }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        mutate(slotKey, (prev) => ({
          ...prev,
          forking: false,
          error: errJson?.error || `HTTP ${res.status}`,
        }));
        return;
      }
      const { id } = (await res.json()) as { id: string };
      // Clear forked exchanges and close this panel before switching into the new branched session.
      mutate(slotKey, (prev) => ({ ...prev, open: false, forking: false, exchanges: [] }));
      await opts.onOpenForkedChat?.(id);
    } catch (err) {
      mutate(slotKey, (prev) => ({
        ...prev,
        forking: false,
        error: err instanceof Error ? err.message : "Couldn't branch the session",
      }));
    }
  }, [opts, slotKey]);

  return {
    state,
    openPanel,
    closePanel,
    setDraft,
    removeQuote,
    clearHistory,
    stop,
    ask,
    forkToChat,
  };
}
