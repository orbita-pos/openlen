import type { LocalMenus } from "@/components/workspace-v2/chat/runtime/types";
import type { Call } from "./folders";

type Command = NonNullable<ReturnType<LocalMenus["commands"]>>[number];

/** How long what a folder has is taken as it was: another program may be writing in it. */
const FRESH = 5_000;
const NONE: readonly string[] = [];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The commands and the files of each chat, asked to Rust when the person types `/` or `@`. What was known shows meanwhile. */
export function createMenus(call: Call, { label, searching }: { readonly label: string; readonly searching: string }) {
  const commands = new Map<string, readonly Command[]>();
  const files = new Map<string, readonly string[]>();
  /** When its files were last asked for. */
  const asked = new Map<string, number>();
  const asking = new Map<string, object>();
  const listeners = new Set<() => void>();
  const tell = () => { for (const l of listeners) l(); };
  const keep = <T>(all: Map<string, T>, chat: string, now: T) => { if (!same(all.get(chat), now)) all.set(chat, now); };
  const where = new Map<string, string>();
  const drop = (chat: string) => { for (const all of [commands, files, asked, asking]) all.delete(chat); };
  return {
    listen: (listener) => { listeners.add(listener); return () => void listeners.delete(listener); },
    commands: (chat) => commands.get(chat),
    searching: (chat) => asking.has(chat) && !commands.has(chat),
    askCommands(chat) {
      if (asking.has(chat)) return;
      const mine = {};
      asking.set(chat, mine);
      // One that can't say them has no menu, and is asked again the next time.
      void call<readonly Command[]>("list_commands", { id: chat }).catch(() => null).then((now) => {
        // Moved meanwhile: those are of where it was.
        if (asking.get(chat) !== mine) return;
        asking.delete(chat);
        if (now) keep(commands, chat, now);
        tell();
      });
      tell();
    },
    files: (chat) => files.get(chat) ?? NONE,
    askFiles(chat) {
      const last = asked.get(chat);
      if (last !== undefined && Date.now() - last < FRESH) return;
      const at = where.get(chat);
      asked.set(chat, Date.now());
      void call<readonly string[]>("list_mentionable", { id: chat }).then((there) => {
        if (where.get(chat) !== at) return;
        keep(files, chat, there);
        tell();
      }, () => void asked.delete(chat));
    },
    /** It has just worked there. */
    stale: (chat: string) => void asked.delete(chat),
    /** Where it works now: somewhere else, nothing of what was known is. */
    at(chat: string, folders: string) {
      if (where.get(chat) === folders) return;
      where.set(chat, folders);
      drop(chat);
      tell();
    },
    forget(chat: string) {
      where.delete(chat);
      drop(chat);
    },
    words: { commands: label, searching },
  } satisfies LocalMenus & Record<string, unknown>;
}

export type Menus = ReturnType<typeof createMenus>;
