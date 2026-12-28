"use client";

// THE CHATS OF A LOCAL HOST (Len Desktop): the same list as the web's (`use-chat-sessions.ts`), kept by the host itself.
// Each chat has its name from the start, so nothing is adopted; it enters the list with its first message.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { StoredChatTurn } from "@/lib/projects/types";
import type { ChatHost, EarlierPart, LocalSend, LocalStart } from "./chat-host";
import type { LocalHistory, LocalRuntime } from "./runtime/types";
import type { ChatSessions } from "./use-chat-sessions";

type Asks = Pick<Extract<ChatHost, { kind: "local" }>, "begin" | "onBegun" | "go" | "onWent" | "onSessions" | "sends">;

interface View {
  readonly id: string;
  readonly turns: StoredChatTurn[];
  /** One per mounted view: a chat opened again is painted from what was kept. */
  readonly slot: number;
  /** What its box is to be filled in with. */
  readonly start?: LocalStart;
  readonly earlier?: readonly EarlierPart[] | undefined;
  /** What the host has for it: its turn starts with that. */
  readonly delivery?: string;
}
interface Open {
  readonly id: string | null;
  readonly views: readonly View[];
}

/** A box that hasn't been filled in yet, with this too. */
const after = (was: LocalStart, more: LocalStart): LocalStart => ({
  ...was,
  draft: !was.draft.trim() || was.draft === more.instead ? more.draft : `${was.draft.trimEnd()}\n\n${more.draft}`.trimEnd(),
  files: [...was.files, ...more.files],
  images: [...(was.images ?? []), ...(more.images ?? [])],
});

export function useLocalChats(history: LocalHistory, runtime: LocalRuntime, { begin = null, onBegun, go, onWent, onSessions, sends }: Asks = {}) {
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
  /** Left by the host's doing, not by the person's: what they were writing there stays until they come back. */
  const held = useRef<string | null>(null);
  /** With something in their box that hasn't been sent: leaving them doesn't lose it. */
  const filled = useRef(new Set<string>());
  /** Nobody has answered them yet, and whether their message went out isn't known. */
  const waiting = useRef(new Set<string>());
  /** The host has something for them that hasn't started. */
  const due = useRef(new Map<string, string>());
  /** Until its view is there. */
  const arriving = useRef(new Map<string, Promise<void>>());
  const listedRef = useRef(listed);
  const kept = useCallback((id: string) => due.current.has(id) || workingRef.current.has(id) || id === held.current || filled.current.has(id) || waiting.current.has(id) || listedRef.current.some((c) => c.id === id && c.unsent), []);
  const box = useCallback((id: string, on: boolean) => {
    if (on) filled.current.add(id);
    // What it is to be filled in with is still to come.
    else if (!openRef.current.views.some((v) => v.id === id && v.start)) filled.current.delete(id);
  }, []);
  const slots = useRef(0);
  const historyRef = useRef(history);
  historyRef.current = history;

  const show = useCallback((id: string, turns: StoredChatTurn[], start?: LocalStart, earlier = start?.earlier) => {
    const view = { id, turns, slot: ++slots.current, earlier, ...(start ? { start } : {}) };
    change({ id, views: [...openRef.current.views.filter((v) => v.id !== id && kept(v.id)), view] });
  }, [change, kept]);

  /** What was in its box when the host closed. */
  const left = useCallback(async (id: string): Promise<LocalStart | undefined> => {
    const its = await historyRef.current.box?.(id).catch(() => null);
    return its ? { id, ...its } : undefined;
  }, []);

  /** Whether the list has been said once. */
  const known = useRef(false);
  const read = useRef(new Set<string>());

  const clicks = useRef(0);
  const openChat = useCallback(
    async (id: string) => {
      const mine = ++clicks.current;
      if (id === openRef.current.id) return;
      await arriving.current.get(id);
      if (mine !== clicks.current) return;
      if (kept(id) && openRef.current.views.some((v) => v.id === id)) {
        if (id === held.current) held.current = null;
        change({ ...openRef.current, id });
        return;
      }
      try {
        // Without it the chat is still its own.
        const earlier = await historyRef.current.earlier?.(id).catch(() => undefined);
        const turns = await historyRef.current.read(id);
        const was = await left(id);
        // Not the host's any more, by the list that came meanwhile: it may be of somebody who is no longer signed in.
        if (mine !== clicks.current || (known.current && !listedRef.current.some((c) => c.id === id))) return;
        read.current.add(id);
        used.current.add(id);
        // Meanwhile the host started something in it: that view is following it.
        if (kept(id) && openRef.current.views.some((v) => v.id === id)) return change({ ...openRef.current, id });
        if (was) filled.current.add(id);
        show(id, turns, was, earlier);
      } catch {
        /* stays on the chat it had */
      }
    },
    [show, change, kept, left],
  );

  const create = useCallback(async () => {
    clicks.current += 1;
    const now = openRef.current.id;
    if (now !== null && !used.current.has(now)) return null;
    // The one that was being written and hasn't begun is the new one.
    const written = openRef.current.views.find((v) => filled.current.has(v.id) && !used.current.has(v.id));
    if (written) change({ ...openRef.current, id: written.id });
    else show(crypto.randomUUID(), []);
    return null;
  }, [show, change]);

  useEffect(() => {
    if (!begin || openRef.current.id === begin.id) return;
    clicks.current += 1;
    held.current = openRef.current.id;
    // It isn't empty: a new one can be opened over it.
    used.current.add(begin.id);
    show(begin.id, [], begin);
    onBegun?.();
  }, [begin, onBegun, show]);
  /** Its box has been filled in: it is the person's from now on. */
  const started = useCallback((id: string) => {
    change({ ...openRef.current, views: openRef.current.views.map((v) => (v.id === id ? { id, turns: v.turns, slot: v.slot, earlier: v.earlier } : v)) });
  }, [change]);

  const deliver = useCallback(async ({ id, chat }: LocalSend) => {
    due.current.set(chat, id);
    const there = () => openRef.current.views.some((v) => v.id === chat);
    let view: View | null = null;
    if (!there()) {
      const earlier = await historyRef.current.earlier?.(chat).catch(() => undefined);
      // A new one isn't written down yet.
      const turns = await historyRef.current.read(chat).catch(() => []);
      const was = await left(chat);
      if (was) filled.current.add(chat);
      view = { id: chat, turns, slot: ++slots.current, earlier, ...(was ? { start: was } : {}) };
    }
    // Something newer came for it.
    if (due.current.get(chat) !== id) return;
    const views = view && !there() ? [...openRef.current.views, view] : openRef.current.views;
    change({ ...openRef.current, views: views.map((v) => (v.id === chat ? { ...v, delivery: id } : v)) });
  }, [change, left]);
  const delivered = useRef(new Set<string>());
  useEffect(() => {
    for (const send of sends ?? []) {
      if (delivered.current.has(send.id)) continue;
      delivered.current.add(send.id);
      const arrives = deliver(send).finally(() => { if (arriving.current.get(send.chat) === arrives) arriving.current.delete(send.chat); });
      arriving.current.set(send.chat, arrives);
    }
  }, [sends, deliver]);

  const told = useRef({ onWent, onSessions });
  told.current = { onWent, onSessions };
  /** The last wish of the host's, while it is read. */
  const going = useRef<Promise<void> | null>(null);
  useEffect(() => {
    if (!go) return;
    const { n, to } = go;
    const went = () => told.current.onWent?.(n);
    if (typeof to === "object" && "open" in to) {
      going.current = openChat(to.open).then(() => {
        if (openRef.current.id !== to.open) return;
        if (to.add !== undefined) {
          const start: LocalStart = { id: to.open, draft: to.add, files: to.files ?? [], images: to.images ?? [], adds: true, ...(to.instead === undefined ? {} : { instead: to.instead }) };
          filled.current.add(to.open);
          change({ ...openRef.current, views: openRef.current.views.map((v) => (v.id === to.open ? { ...v, start: v.start ? after(v.start, start) : start } : v)) });
        }
        went();
      });
      return;
    }
    if (to === "new") void create();
    else {
      clicks.current += 1;
      const start = to === "another" ? null : to.begin;
      const now = openRef.current.id;
      if (!start) {
        // The one there was is another's now, or no more: neither it nor what is in its box stays.
        if (now !== null) {
          filled.current.delete(now);
          historyRef.current.keepBox?.(now, null);
        }
        show(crypto.randomUUID(), []);
      } else if (filled.current.has(start.id) && openRef.current.views.some((v) => v.id === start.id)) {
        // Left without being sent: it is as they left it.
        change({ ...openRef.current, id: start.id });
      } else if (start.draft || start.files.length > 0 || start.images?.length) {
        filled.current.add(start.id);
        if (start.apart) used.current.add(start.id);
        show(start.id, [], start);
      } else {
        const written = openRef.current.views.find((v) => v.id !== start.id && filled.current.has(v.id) && !used.current.has(v.id));
        if (written) change({ ...openRef.current, id: written.id });
        else show(start.id, [], start);
      }
    }
    went();
  }, [go, openChat, create, show, change]);

  // Each ask is numbered: an answer that arrives after a newer one is dropped.
  const asked = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const list = await historyRef.current.list();
      if (mine !== asked.current) return list;
      const had = listedRef.current;
      const first = !known.current;
      listedRef.current = list;
      known.current = true;
      setListed(list);
      // The host no longer has it: going on in it would begin another one under what is on screen.
      const { id } = openRef.current;
      if (id !== null && (had.some((c) => c.id === id) || (first && read.current.has(id))) && !list.some((c) => c.id === id) && !workingRef.current.has(id)) {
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
  const listedOnce = useRef(false);
  useEffect(() => {
    const first = !listedOnce.current;
    listedOnce.current = true;
    void reload().then(async (list) => {
      if (!first) return;
      await going.current;
      if (openRef.current.id !== null) return;
      if (list?.[0]) await openChat(list[0].id);
      if (openRef.current.id === null) await create();
    });
  }, [history, reload, openChat, create]);

  useEffect(() => {
    if (open.id !== null) historyRef.current.onOpen?.(open.id);
  }, [open.id]);

  const tracked = useMemo<LocalRuntime>(
    () => ({
      ...runtime,
      start(key, text, ...rest) {
        const run = runtime.start(key, text, ...rest);
        const mark = (on: boolean) => {
          if (on) workingRef.current.add(key.threadId);
          else workingRef.current.delete(key.threadId);
          setWorking(new Set(workingRef.current));
        };
        used.current.add(key.threadId);
        // Whatever this turn is, it takes what the host had for it.
        due.current.delete(key.threadId);
        if (!listedRef.current.some((c) => c.id === key.threadId && !c.unsent)) waiting.current.add(key.threadId);
        mark(true);
        return {
          ...run,
          events: (async function* () {
            let first = true;
            try {
              for await (const event of run.events) {
                if (event.kind === "end") mark(false);
                else waiting.current.delete(key.threadId);
                yield event;
                // Written down by now: a new chat shows as soon as its agent answers.
                if (first) void reload();
                first = false;
              }
            } finally {
              if (workingRef.current.has(key.threadId)) mark(false);
              // From here on it is the list that says it.
              void reload().then(() => { if (!workingRef.current.has(key.threadId)) waiting.current.delete(key.threadId); });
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
      if (held.current === id) held.current = null;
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

  const sessions = useMemo(() => listed.map((c) => ({ ...c, working: working.has(c.id) })), [listed, working]);
  useEffect(() => told.current.onSessions?.(known.current ? sessions : null, open.id), [sessions, open.id]);
  const chats = useMemo<ChatSessions>(
    () => ({
      sessions,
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
    [sessions, open.id, openChat, create, rename, remove, reload],
  );
  return { runtime: tracked, chats, started, box, views: open.views.filter((v) => v.id === open.id || kept(v.id) || working.has(v.id)) };
}
