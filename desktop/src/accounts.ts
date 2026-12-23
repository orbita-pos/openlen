import { useSyncExternalStore } from "react";
import type { Call } from "./folders";
import type { Limits } from "./usage";

/** `accounts.rs`'s Account. Null is the usual one: whichever the agent uses by itself. */
export interface Account { readonly id: string | null; readonly name: string | null; readonly chosen: boolean }

/** «asking» until it is read, «out» when nobody is signed in there, null when it can't be told. */
export type Left = Limits | "asking" | "out" | null;

/** With the usual one: `accounts.rs`'s MOST. */
export const MOST = 5;
/** What was read this long ago still holds. */
const FRESH = 60_000;
const USUAL: Account = { id: null, name: null, chosen: true };

/** The person's accounts. Nothing here changes which is chosen but `choose`, `add` and `remove`, which they ask for.
    `onChange` hears that the chats and what each can use may be others, and which chats are gone. */
export function createAccounts(call: Call, onChange: (gone: readonly string[]) => void) {
  let all: readonly Account[] = [USUAL];
  let adding = false;
  let looking = false;
  let version = 0;
  const homes = new Map<string, string | null>();
  /** Those given to a chat that hasn't begun. */
  const given = new Map<string, string | null>();
  const read = new Map<string | null, { readonly left: Left; readonly at: number }>();
  const listeners = new Set<() => void>();
  const tell = () => { version++; for (const l of listeners) l(); };
  const again = async () => {
    const list = await call<readonly Account[]>("list_accounts").catch(() => null);
    if (!Array.isArray(list) || list.length === 0) return;
    all = list;
    tell();
  };
  const chosen = () => all.find((a) => a.chosen)?.id ?? null;
  const figure = async (id: string | null) => {
    const left = await call<Limits>("read_account_limits", { account: id }).catch((why): Left => (why === "signedOut" ? "out" : null));
    read.set(id, { left: left ?? null, at: Date.now() });
    tell();
    return left ?? null;
  };
  const due = () => all.find((a) => Date.now() - (read.get(a.id)?.at ?? 0) >= FRESH);
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    version: () => version,
    /** Once they are known. */
    ready: again(),
    list: () => all,
    limits: (id: string | null): Left => read.get(id)?.left ?? null,
    /** While the person signs in in their browser. */
    adding: () => adding,
    /** The chats that were listed, with whose each is. */
    heard(chats: readonly { readonly id: string; readonly home?: string | null }[]) {
      homes.clear();
      for (const { id, home } of chats) homes.set(id, home ?? null);
    },
    /** The account that chat goes on in or, if it hasn't begun, would begin in. */
    of: (chat: string | null) => (chat !== null && homes.has(chat) ? homes.get(chat)! : chat !== null && given.has(chat) ? given.get(chat)! : chosen()),
    begun: (chat: string) => homes.has(chat),
    given: (chat: string) => given.has(chat),
    /** That chat, which hasn't begun, will do it in that account. */
    give: (chat: string, id: string | null) => void given.set(chat, id),
    /** How many chats go with it, also those that aren't listed. */
    count: (id: string) => call<number>("count_chats", { account: id }),
    /** When the person looks. One after another: each takes a process of the agent's a few seconds. */
    look() {
      if (looking || !due()) return;
      looking = true;
      for (const { id } of all) if (!read.has(id)) read.set(id, { left: "asking", at: 0 });
      tell();
      void (async () => {
        for (let next = due(); next; next = due()) {
          await figure(next.id);
        }
        looking = false;
      })();
    },
    /** Now, whatever its age. */
    ask: figure,
    async choose(id: string | null) {
      await call("choose_account", { account: id });
      await again();
      onChange([]);
    },
    /** Comes back once the person has signed in. Rejects with a code. */
    async add(name: string) {
      adding = true;
      tell();
      try {
        await call("add_account", { name });
        await again();
      } finally {
        adding = false;
        tell();
      }
      onChange([]);
    },
    cancel: () => call<void>("cancel_sign_in"),
    async rename(id: string | null, name: string) {
      await call("rename_account", { account: id, name });
      await again();
      onChange([]);
    },
    async remove(id: string) {
      await call("remove_account", { account: id });
      const gone = [...homes].filter(([, home]) => home === id).map(([chat]) => chat);
      for (const chat of gone) homes.delete(chat);
      read.delete(id);
      await again();
      onChange(gone);
    },
    /** Somebody has signed in there again. */
    renew(id: string | null) { read.delete(id); tell(); },
  };
}
export type Accounts = ReturnType<typeof createAccounts>;

/** Draws again whenever something of them changes. */
export const useAccounts = (accounts: Accounts) => useSyncExternalStore(accounts.subscribe, accounts.version);
