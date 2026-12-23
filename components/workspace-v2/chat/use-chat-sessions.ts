"use client";

// THE CHATS OF THE PANEL (spec local 2026-11-28-varios-chats-como-claude-code), like Claude Code's session list: the
// owner's chats (Len's of a project, or an agent's), which one is open and its history, ✎ a new one, rename, delete.
// Opening a chat loads its history; deleting the open one opens the newest left, or a new one.
import { useCallback, useEffect, useRef, useState } from "react";

import type { StoredChatTurn } from "@/lib/projects/types";

export interface ChatSessionView {
  readonly id: string;
  readonly title: string;
  readonly lastActiveAt: string;
  readonly working: boolean;
  /** Its title is still being written (a person's turn just ended): the list asks again until it arrives. */
  readonly titlePending?: boolean;
  /** Beside its title, when the host has something to say of it. */
  readonly note?: string;
}

/** While a title is pending, the list asks again this often, at most this many times in a row. */
const TITLE_RETRY_MS = 3000;
const TITLE_RETRIES = 6;

export type ChatsOwner = { readonly projectId: string } | { readonly assistantId: string };

/** The chat the panel shows: its id (null = none yet; the first turn's chat is adopted) and, when it was opened here,
 *  its history; `slot` changes only when the person switches chat (the chat view remounts).
 *  `draft` is true when the user clicked "New chat" and hasn't sent a first message yet (not persisted in DB). */
export interface OpenChat {
  readonly id: string | null;
  readonly history: StoredChatTurn[] | null;
  readonly startsWith: string | null;
  readonly slot: number;
  readonly draft?: boolean;
}

export interface ChatSessions {
  readonly sessions: ChatSessionView[] | null;
  readonly open: OpenChat;
  openChat(id: string): Promise<void>;
  /** Opens a local empty draft chat without persisting a row until the first message is sent. */
  create(): Promise<string | null>;
  /** Persists the current draft chat on demand (for non-agent writes like team messages) and returns its id. */
  ensurePersisted(): Promise<string | null>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<"ok" | "busy" | "error">;
  /** The server named the chat a turn ran in (the panel had none): no remount. */
  adopt(id: string): void;
  /** The open chat changed (a turn ended): its history again, and the list. */
  refresh(): Promise<void>;
  reload(): Promise<void>;
}

const ownerQuery = (o: ChatsOwner) => ("assistantId" in o ? `assistant=${encodeURIComponent(o.assistantId)}` : `project=${encodeURIComponent(o.projectId)}`);

export function useChatSessions(owner: ChatsOwner, initialChatId: string | null): ChatSessions {
  const [sessions, setSessions] = useState<ChatSessionView[] | null>(null);
  const [open, setOpen] = useState<OpenChat>({ id: initialChatId, history: null, startsWith: null, slot: 0 });
  const openRef = useRef(open);
  openRef.current = open;
  const key = ownerQuery(owner);

  // Each ask is numbered; an answer that arrives after a newer one is dropped (found with real turns: the list asked at a
  // turn's start and at its end, the first answer came last and put «Chat nuevo» back).
  const asked = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const res = await fetch(`/api/chats?${key}`, { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { sessions?: ChatSessionView[] };
      if (mine !== asked.current) return;
      setSessions(body.sessions ?? []);
    } catch {
      /* the list waits for the next try */
    }
  }, [key]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // The title is written seconds after the turn ends (found with real turns: the list kept «Chat nuevo»). Like Claude
  // Code's session list, it shows when it arrives: ask again while one is pending — a few times, never forever.
  const titleTries = useRef(0);
  useEffect(() => {
    if (!sessions?.some((s) => s.titlePending)) {
      titleTries.current = 0;
      return;
    }
    if (titleTries.current >= TITLE_RETRIES) return;
    const timer = setTimeout(() => {
      titleTries.current += 1;
      void reload();
    }, TITLE_RETRY_MS);
    return () => clearTimeout(timer);
  }, [sessions, reload]);

  const loadHistory = useCallback(async (id: string) => {
    const res = await fetch(`/api/chats/${encodeURIComponent(id)}/messages`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as { chatHistory?: StoredChatTurn[]; startsWith?: string };
  }, []);

  const openChat = useCallback(
    async (id: string) => {
      if (id === openRef.current.id && openRef.current.slot > 0) return;
      try {
        const body = await loadHistory(id);
        setOpen((o) => ({ id, history: body.chatHistory ?? [], startsWith: body.startsWith ?? null, slot: o.slot + 1, draft: false }));
      } catch {
        /* stays on the chat it had */
      }
    },
    [loadHistory],
  );

  // Lazy "New chat": opens a clean local draft without creating an empty DB row.
  // Clicking "New chat" repeatedly while already on an empty draft is a no-op;
  // the real session row is created only when the user sends their first message.
  const create = useCallback(async () => {
    if (openRef.current.id === null && openRef.current.draft) return null;
    setOpen((o) => ({ id: null, history: [], startsWith: null, slot: o.slot + 1, draft: true }));
    return null;
  }, []);

  const ensurePersisted = useCallback(async () => {
    if (openRef.current.id) return openRef.current.id;
    try {
      const res = await fetch("/api/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify("assistantId" in owner ? { assistantId: owner.assistantId } : { projectId: owner.projectId }),
      });
      if (!res.ok) return null;
      const { id } = (await res.json()) as { id: string };
      setOpen((o) => ({ ...o, id, draft: false }));
      void reload();
      return id;
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);

  const rename = useCallback(
    async (id: string, title: string) => {
      await fetch(`/api/chats/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customTitle: title.trim() || null }),
      }).catch(() => null);
      await reload();
    },
    [reload],
  );

  const remove = useCallback(
    async (id: string): Promise<"ok" | "busy" | "error"> => {
      const res = await fetch(`/api/chats/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
      if (!res) return "error";
      if (res.status === 409) return "busy";
      if (!res.ok) return "error";
      const left = (sessions ?? []).filter((s) => s.id !== id);
      setSessions(left);
      if (openRef.current.id === id) {
        if (left[0]) await openChat(left[0].id);
        else await create();
      }
      void reload();
      return "ok";
    },
    [sessions, openChat, create, reload],
  );

  const adopt = useCallback(
    (id: string) => {
      setOpen((o) => (o.id === id && !o.draft ? o : { ...o, id, draft: false }));
      void reload();
    },
    [reload],
  );

  const refresh = useCallback(async () => {
    // A turn ended: its title is on its way, so the asking gets its tries back.
    titleTries.current = 0;
    // Whatever chat it is, its OWN history: the parent's may be another chat's by now (the fallback moved).
    const id = openRef.current.id;
    if (id) {
      try {
        const body = await loadHistory(id);
        setOpen((o) => (o.id === id ? { ...o, history: body.chatHistory ?? [] } : o));
      } catch {
        /* the next change brings it */
      }
    }
    await reload();
  }, [loadHistory, reload]);

  return { sessions, open, openChat, create, ensurePersisted, rename, remove, adopt, refresh, reload };
}
