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
}

export type ChatsOwner = { readonly projectId: string } | { readonly assistantId: string };

/** The chat the panel shows: its id (null = none yet; the first turn's chat is adopted) and, when it was opened here,
 *  its history; `slot` changes only when the person switches chat (the chat view remounts). */
export interface OpenChat {
  readonly id: string | null;
  readonly history: StoredChatTurn[] | null;
  readonly startsWith: string | null;
  readonly slot: number;
}

export interface ChatSessions {
  readonly sessions: ChatSessionView[] | null;
  readonly open: OpenChat;
  openChat(id: string): Promise<void>;
  create(): Promise<string | null>;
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

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/chats?${key}`, { cache: "no-store" });
      if (!res.ok) return;
      setSessions(((await res.json()) as { sessions?: ChatSessionView[] }).sessions ?? []);
    } catch {
      /* the list waits for the next try */
    }
  }, [key]);

  useEffect(() => {
    void reload();
  }, [reload]);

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
        setOpen((o) => ({ id, history: body.chatHistory ?? [], startsWith: body.startsWith ?? null, slot: o.slot + 1 }));
      } catch {
        /* stays on the chat it had */
      }
    },
    [loadHistory],
  );

  const create = useCallback(async () => {
    try {
      const res = await fetch("/api/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify("assistantId" in owner ? { assistantId: owner.assistantId } : { projectId: owner.projectId }),
      });
      if (!res.ok) return null;
      const { id } = (await res.json()) as { id: string };
      setOpen((o) => ({ id, history: [], startsWith: null, slot: o.slot + 1 }));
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
      setOpen((o) => (o.id === id ? o : { ...o, id }));
      void reload();
    },
    [reload],
  );

  const refresh = useCallback(async () => {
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

  return { sessions, open, openChat, create, rename, remove, adopt, refresh, reload };
}
