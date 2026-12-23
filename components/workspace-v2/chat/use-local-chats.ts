"use client";

// THE CHATS OF A LOCAL HOST (Len Desktop): the same list as the web's (`use-chat-sessions.ts`), kept by the host itself.
// Each chat has its name from the start, so nothing is adopted; it enters the list with its first message.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { StoredChatTurn } from "@/lib/projects/types";
import type { LocalHistory, LocalRuntime } from "./runtime/types";
import type { ChatSessions } from "./use-chat-sessions";

/** The chat on screen, for a reload of this window: a new one opens the latest. */
const OPEN_KEY = "len:open-chat";

interface View {
  readonly id: string;
  readonly turns: StoredChatTurn[];
  /** One per mounted view: a chat opened again is painted from what was kept. */
  readonly slot: number;
}
interface Open {
  readonly id: string | null;
  readonly views: readonly View[];
}

const remembered = () => {
  try {
    return window.sessionStorage.getItem(OPEN_KEY);
  } catch {
    return null;
  }
};

export function useLocalChats(history: LocalHistory, runtime: LocalRuntime) {
  const [listed, setListed] = useState<Awaited<ReturnType<LocalHistory["list"]>>>([]);
  const [open, setOpen] = useState<Open>({ id: null, views: [] });
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set());
  // Written with the state, not after its render: what follows a change already sees it.
  const openRef = useRef(open);
  const change = useCallback((next: Open) => {
    openRef.current = next;
    setOpen(next);
  }, []);
  // Read by `openChat` at the click, never a render late.
  const workingRef = useRef(new Set<string>());
  const used = useRef(new Set<string>());
  const slots = useRef(0);
  const historyRef = useRef(history);
  historyRef.current = history;

  const show = useCallback((id: string, turns: StoredChatTurn[]) => {
    const view = { id, turns, slot: ++slots.current };
    change({ id, views: [...openRef.current.views.filter((v) => v.id !== id && workingRef.current.has(v.id)), view] });
    try {
      window.sessionStorage.setItem(OPEN_KEY, id);
    } catch {
      /* a reload opens the latest */
    }
  }, [change]);

  const clicks = useRef(0);
  const openChat = useCallback(
    async (id: string) => {
      const mine = ++clicks.current;
      if (id === openRef.current.id) return;
      if (workingRef.current.has(id)) {
        change({ ...openRef.current, id });
        return;
      }
      try {
        const turns = await historyRef.current.read(id);
        if (mine !== clicks.current) return;
        used.current.add(id);
        show(id, turns);
      } catch {
        /* stays on the chat it had */
      }
    },
    [show, change],
  );

  const create = useCallback(async () => {
    clicks.current += 1;
    const now = openRef.current.id;
    if (now === null || used.current.has(now)) show(crypto.randomUUID(), []);
    return null;
  }, [show]);

  // Each ask is numbered: an answer that arrives after a newer one is dropped.
  const asked = useRef(0);
  const listedRef = useRef(listed);
  const reload = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const list = await historyRef.current.list();
      if (mine !== asked.current) return list;
      const had = listedRef.current;
      listedRef.current = list;
      setListed(list);
      // The host no longer has it: going on in it would begin another one under what is on screen.
      const { id } = openRef.current;
      if (id !== null && had.some((c) => c.id === id) && !list.some((c) => c.id === id) && !workingRef.current.has(id)) {
        if (list[0]) await openChat(list[0].id);
        if (openRef.current.id === id) await create();
      }
      return list;
    } catch {
      // The host says why, in its notice.
      return null;
    }
  }, [openChat, create]);

  // A different history object may be a different account: its list, over the chat that is open.
  const started = useRef(false);
  useEffect(() => {
    const first = !started.current;
    started.current = true;
    void reload().then(async (list) => {
      if (!first) return;
      const last = list?.find((c) => c.id === remembered()) ?? list?.[0];
      if (last) await openChat(last.id);
      if (openRef.current.id === null) await create();
    });
  }, [history, reload, openChat, create]);

  useEffect(() => {
    if (open.id !== null) historyRef.current.onOpen?.(open.id);
  }, [open.id]);

  const tracked = useMemo<LocalRuntime>(
    () => ({
      ...runtime,
      start(key, text, files) {
        const run = runtime.start(key, text, files);
        const mark = (on: boolean) => {
          if (on) workingRef.current.add(key.threadId);
          else workingRef.current.delete(key.threadId);
          setWorking(new Set(workingRef.current));
        };
        used.current.add(key.threadId);
        mark(true);
        return {
          ...run,
          events: (async function* () {
            let first = true;
            try {
              for await (const event of run.events) {
                if (event.kind === "end") mark(false);
                yield event;
                // Written down by now: a new chat shows as soon as its agent answers.
                if (first) void reload();
                first = false;
              }
            } finally {
              if (workingRef.current.has(key.threadId)) mark(false);
              void reload();
            }
          })(),
        };
      },
    }),
    [runtime, reload],
  );

  const rename = useCallback(
    async (id: string, title: string) => {
      await historyRef.current.rename(id, title).catch(() => {});
      await reload();
    },
    [reload],
  );

  const remove = useCallback(
    async (id: string): Promise<"ok" | "busy" | "error"> => {
      if (workingRef.current.has(id)) return "busy";
      const result = await historyRef.current.remove(id).catch(() => "error" as const);
      if (result !== "ok") return result;
      const left = listed.filter((c) => c.id !== id);
      listedRef.current = left;
      setListed(left);
      if (openRef.current.id === id) {
        if (left[0]) await openChat(left[0].id);
        if (openRef.current.id === id) await create();
      }
      void reload();
      return "ok";
    },
    [listed, openChat, create, reload],
  );

  const chats = useMemo<ChatSessions>(
    () => ({
      sessions: listed.map((c) => ({ ...c, working: working.has(c.id) })),
      open: { id: open.id, history: null, startsWith: null, slot: 0 },
      openChat,
      create,
      ensurePersisted: async () => openRef.current.id,
      rename,
      remove,
      adopt: () => {},
      refresh: async () => {},
      reload: async () => void (await reload()),
    }),
    [listed, working, open.id, openChat, create, rename, remove, reload],
  );
  return { runtime: tracked, chats, views: open.views.filter((v) => v.id === open.id || working.has(v.id)) };
}
