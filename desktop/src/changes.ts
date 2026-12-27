import { useSyncExternalStore } from "react";
import { diffDeFichero, type TrozoDelDiff } from "@/lib/workspace-v2/diff-de-ficheros";

/** `history.rs`'s Edit: one place of a file that a step changed. */
export interface Edit {
  readonly path: string;
  /** Where it starts now. */
  readonly line: number | null;
  /** Null: the file is new. */
  readonly old: string | null;
  readonly new: string;
  /** Too long to keep: only that it changed. */
  readonly long: boolean;
  /** `snapshots.rs`'s Shown: why it can't be seen, and that the file is no longer there. */
  readonly why?: Why | null;
  readonly gone?: boolean;
}
export type Why = "secret" | "big" | "binary" | "ends" | "lost";
export interface Change { readonly id: string; readonly edits: readonly Edit[] }

export interface Place {
  readonly added: number;
  readonly removed: number;
  readonly parts: readonly TrozoDelDiff[];
  readonly line: number | null;
  readonly long: boolean;
  readonly why: Why | null;
}
export interface ChangedFile {
  readonly path: string;
  readonly name: string;
  readonly folder: string;
  readonly isNew: boolean;
  readonly isGone: boolean;
  readonly added: number;
  readonly removed: number;
  /** In the order they were made. */
  readonly places: readonly Place[];
}

const NONE: readonly ChangedFile[] = [];
// Windows says the same file with either slash and any case.
const plain = (path: string) => path.replaceAll("\\", "/").replace(/^\/(?=[a-z]:)/i, "");
const same = (path: string) => plain(path).toLowerCase();

/** As it is called in the folder of its conversation. */
export function within(path: string, folder: string | null | undefined) {
  const root = folder ? `${plain(folder).replace(/\/$/, "")}/` : null;
  return root && same(path).startsWith(root.toLowerCase()) ? path.slice(root.length) : path;
}

/** One entry per file, the last one changed first. */
export function filesOf(changes: Iterable<Change>): readonly ChangedFile[] {
  const files = new Map<string, Edit[]>();
  for (const { edits } of changes) {
    for (const edit of edits) {
      const key = same(edit.path);
      const all = files.get(key) ?? [];
      files.delete(key);
      files.set(key, [...all, edit]);
    }
  }
  return [...files.values()].reverse().map((edits) => {
    const path = plain(edits[0]!.path);
    const cut = path.lastIndexOf("/");
    const places = edits.map((e): Place => {
      const { anadidas, quitadas, trozos } = diffDeFichero(e.old, e.new);
      return { added: anadidas, removed: quitadas, parts: trozos, line: e.line, long: e.long, why: e.why ?? null };
    });
    const sum = (of: "added" | "removed") => places.reduce((n, p) => n + p[of], 0);
    return { path, name: path.slice(cut + 1), folder: path.slice(0, Math.max(cut, 0)), isNew: edits[0]!.old === null && !edits[0]!.long, isGone: edits.at(-1)!.gone === true, added: sum("added"), removed: sum("removed"), places };
  });
}

/** `commands.rs`'s Changed. */
export interface Changed {
  readonly whole: readonly Edit[];
  readonly last: readonly Edit[];
  readonly partial: boolean;
  /** The turn at work: what it says it has edited. */
  readonly working: { readonly id: string; readonly changes: readonly Change[] } | null;
}
export type Scope = "chat" | "last";
/** `said`: only what it says it edits is known. `partial`: of some turns. */
export type Known = "said" | "partial" | "whole";

interface Chat {
  /** What its steps say. Once what the finished turns did is read, only those of turns that aren't among them. */
  steps: Map<string, { readonly change: Change; readonly run: string | null; readonly at: number }>;
  read: Changed | null;
  asked: number;
}
export type ReadChanges = (chat: string) => Promise<Changed | null | undefined>;

/** What was changed in each conversation, and which one is on screen. While a turn works, what its steps say; then, how
    the folder was before and after it. */
export function createChanges(ask?: ReadChanges) {
  const chats = new Map<string, Chat>();
  let open: string | null = null;
  let scope: Scope = "chat";
  let shown = NONE;
  let count = 0;
  const listeners = new Set<() => void>();
  const of = (id: string) => {
    const chat = chats.get(id) ?? { steps: new Map(), read: null, asked: 0 };
    chats.set(id, chat);
    return chat;
  };
  const look = () => {
    const mine = open === null ? undefined : chats.get(open);
    const steps = [...(mine?.steps.values() ?? [])].map((s) => s.change);
    const read = mine?.read;
    const before = !read ? [] : scope === "chat" ? read.whole : steps.length > 0 ? [] : read.last;
    const all = before.length > 0 ? [{ id: "", edits: before }, ...steps] : steps;
    shown = all.length > 0 ? filesOf(all) : NONE;
    for (const l of listeners) l();
  };
  const load = async (id: string) => {
    if (!ask) return;
    const chat = of(id);
    const mine = ++chat.asked;
    const mark = count;
    const read = await ask(id).catch(() => null);
    if (!Array.isArray(read?.whole) || chats.get(id) !== chat || chat.asked !== mine) return;
    chat.read = read;
    const { working } = read;
    const steps: Chat["steps"] = new Map();
    for (const change of working?.changes ?? []) steps.set(change.id, { change, run: working!.id, at: mark });
    // What was heard since it was asked isn't in what it says.
    for (const [key, step] of chat.steps) if (step.run !== null && (step.at > mark || step.run === working?.id)) steps.set(key, step);
    chat.steps = steps;
    if (id === open) look();
  };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    files: () => shown,
    scope: () => scope,
    known: (): Known => {
      const read = open === null ? null : chats.get(open)?.read;
      return !read ? "said" : read.partial ? "partial" : "whole";
    },
    see(to: Scope) {
      if (scope === to) return;
      scope = to;
      look();
    },
    open(chat: string) {
      if (chat === open) return;
      open = chat;
      look();
      void load(chat);
    },
    /** A turn of it is over. One that isn't on screen is read once it is. */
    ended(chat: string) {
      if (chat === open) void load(chat);
    },
    /** Each one takes the place of what was said before of that step. Without `run`, they are of turns that were over. */
    add(id: string, changes: readonly Change[], run: string | null = null) {
      if (changes.length === 0) return;
      const chat = of(id);
      if (run === null && chat.read) return;
      for (const change of changes) chat.steps.set(change.id, { change, run, at: ++count });
      if (id === open) look();
    },
    forget(chat: string) {
      if (chats.delete(chat) && chat === open) look();
    },
  };
}
export type Changes = ReturnType<typeof createChanges>;

const still = () => () => {};
const none = () => NONE;
const all = (): Scope => "chat";
const said = (): Known => "said";
export const useChanges = (changes: Changes | undefined) => useSyncExternalStore(changes?.listen ?? still, changes?.files ?? none);
export const useScope = (changes: Changes | undefined) => useSyncExternalStore(changes?.listen ?? still, changes?.scope ?? all);
export const useKnown = (changes: Changes | undefined) => useSyncExternalStore(changes?.listen ?? still, changes?.known ?? said);
