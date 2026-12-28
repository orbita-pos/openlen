import { useSyncExternalStore } from "react";

/** What the person says of a line that was changed. */
export interface Note {
  readonly path: string;
  /** The line as it is now. Null: one that went, or whose place isn't known. */
  readonly line: number | null;
  readonly sign: "+" | "−" | " ";
  readonly code: string;
  readonly says: string;
}
export const keyOf = ({ path, line, sign, code }: Omit<Note, "says">) => JSON.stringify([path, line, sign, code]);

const NONE: readonly Note[] = [];

/** The notes of each conversation until they go to its box. Nothing of this is sent. */
export function createNotes() {
  const chats = new Map<string, readonly Note[]>();
  const listeners = new Set<() => void>();
  const put = (chat: string, notes: readonly Note[]) => {
    if (notes.length > 0) chats.set(chat, notes);
    else chats.delete(chat);
    for (const l of listeners) l();
  };
  const of = (chat: string | null) => (chat === null ? NONE : chats.get(chat) ?? NONE);
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    of,
    /** In the place of the one there was of that line. Without words, it goes. */
    write(chat: string, note: Note) {
      const key = keyOf(note);
      const says = note.says.trim();
      const all = of(chat);
      const at = all.findIndex((n) => keyOf(n) === key);
      const its = says ? [{ ...note, says }] : [];
      put(chat, at < 0 ? [...all, ...its] : [...all.slice(0, at), ...its, ...all.slice(at + 1)]);
    },
    /** Those there were when the app closed. */
    putBack: put,
    forget: (chat: string) => { if (chats.has(chat)) put(chat, NONE); },
  };
}
export type Notes = ReturnType<typeof createNotes>;

const still = () => () => {};
export const useNotes = (notes: Notes | undefined, chat: string | null) => useSyncExternalStore(notes?.listen ?? still, () => notes?.of(chat) ?? NONE);

/** All of them, as they go to the box. */
export function textOf(notes: readonly Note[], words: { readonly intro: string; readonly at: string; readonly went: string }, nameOf: (path: string) => string) {
  const one = ({ path, line, sign, code, says }: Note) => {
    const name = nameOf(path);
    const where = line !== null ? words.at.replace("{file}", () => name).replace("{line}", String(line)) : sign === "−" ? words.went.replace("{file}", () => name) : name;
    return `${where}\n> ${code.trim()}\n${says}`;
  };
  return [words.intro, ...notes.map(one)].join("\n\n");
}
