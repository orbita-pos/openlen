import type { LocalBox, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { Before } from "./claude";
import { shownAs, type Shown } from "./files";
import type { Call } from "./folders";
import type { Note } from "./notes";
import type { chosenOf } from "./places";
import type { Review } from "./reviews";
import type { Rewound } from "./rewinds";

/** What the page knows of a chat with something unsent, besides what is in its box. */
export interface More {
  readonly notes?: readonly Note[];
  readonly place?: ReturnType<typeof chosenOf>;
  /** The one it goes on from. */
  readonly source?: { readonly of: LocalRuntime["kind"]; readonly id: string; readonly draft: string; readonly before?: Before };
  readonly rewound?: Rewound;
}
/** `boxes.rs`'s Left. */
export interface Left {
  readonly id: string;
  readonly text: string;
  readonly files: readonly Shown[];
  readonly more: More | null;
  readonly active: number;
  readonly begun: boolean;
  readonly review: Review | null;
  readonly home: readonly [string | null] | null;
  readonly folder: string | null;
}

const LATER = 300;
const NOTHING = JSON.stringify([{ text: "", files: [], more: null }, null]);

/** What isn't sent of one agent's chats, kept by Rust while the app is closed. `about`: what else to keep of a chat, and
 *  what Rust adds by itself, so that a change there is one too. `putBack`: once, for each that was left. */
export function createBoxes(call: Call, about: (chat: string) => { readonly more: More; readonly at: unknown }, putBack: (left: Left, files: LocalBox["files"]) => void, isGiven: (name: string) => boolean) {
  /** Not on screen since the app opened. */
  const left = new Map<string, LocalBox>();
  /** Those of them that hadn't begun: nobody else has them in a list. */
  const rows = new Map<string, { readonly title: string; readonly active: number; readonly folder: string | null }>();
  const now = new Map<string, LocalBox>();
  const said = new Map<string, string>();
  /** The words the app filled a box in with: while they are all there is, nothing of the person's is lost. */
  const own = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const due = new Set<string>();
  const failed = new Set<string>();
  let going: Promise<void> | null = null;

  const ready = Promise.resolve(call<readonly Left[]>("read_boxes")).then((list) => {
    for (const its of Array.isArray(list) ? (list as readonly Left[]) : []) {
      const all = its.files.map(shownAs);
      const files = all.filter((f) => !f.image).map(({ url, name, size }) => ({ url, name, size }));
      if (its.text.trim() || all.length > 0) left.set(its.id, { draft: its.text, files, images: all.filter((f) => f.image).map(({ url, name }) => ({ url, alt: name })) });
      if (!its.begun) rows.set(its.id, { title: its.review?.title || its.text.trim().split("\n")[0]!.slice(0, 80) || all[0]?.name || "…", active: its.active, folder: its.folder });
      // Whatever it says next is another thing.
      said.set(its.id, "");
      putBack(its, files);
    }
  }).catch(() => {});

  const args = (chat: string) => {
    const box = now.get(chat) ?? left.get(chat);
    const { more, at } = about(chat);
    const mine = box && !(own.get(chat) === box.draft && box.images.length === 0 && box.files.every((f) => isGiven(f.name))) ? box : null;
    if (!mine && !more.notes) return { what: { text: "", files: [], more: null }, at: null };
    return { what: { text: mine?.draft ?? "", files: [...(mine?.images ?? []), ...(mine?.files ?? [])].map((f) => f.url.slice(f.url.lastIndexOf("#") + 1)), more }, at };
  };
  // One after another: what was sent must not come back because an older one arrived later.
  const pump = async () => {
    await ready;
    for (const chat of due) {
      due.delete(chat);
      const { what, at } = args(chat);
      const says = JSON.stringify([what, at]);
      if (says === (said.get(chat) ?? NOTHING)) { failed.delete(chat); continue; }
      try {
        await call("keep_box", { id: chat, ...what });
        said.set(chat, says);
        failed.delete(chat);
      } catch {
        failed.add(chat);
      }
    }
  };
  const go = (): Promise<void> => (going ??= pump().finally(() => { going = null; if (due.size > 0) void go(); }));
  const write = (chat: string) => {
    clearTimeout(timers.get(chat));
    timers.delete(chat);
    due.add(chat);
    void go();
  };
  const later = (chat: string) => {
    clearTimeout(timers.get(chat));
    timers.set(chat, setTimeout(() => write(chat), LATER));
  };
  return {
    ready,
    /** Something of it that isn't in its box may be another. */
    look: later,
    async of(chat: string) {
      await ready;
      return left.get(chat) ?? null;
    },
    /** What its box holds. Null: it was sent, or it was emptied. */
    keep(chat: string, box: LocalBox | null) {
      left.delete(chat);
      if (box) { now.set(chat, box); later(chat); }
      else { now.delete(chat); write(chat); }
    },
    /** The app filled in its box with this. */
    filled: (chat: string, draft: string) => void own.set(chat, draft),
    /** It was left before it began. */
    fresh: (chat: string) => rows.has(chat),
    rename(chat: string, title: string) {
      const row = rows.get(chat);
      if (row && title.trim()) rows.set(chat, { ...row, title: title.trim() });
    },
    forget(chat: string) {
      for (const all of [left, rows, now, own]) all.delete(chat);
      write(chat);
    },
    /** With those that hadn't begun. */
    with<T extends { readonly id: string }>(list: readonly T[]) {
      for (const { id } of list) rows.delete(id);
      const mine = [...rows].map(([id, { title, active, folder }]) => ({ id, title, lastActiveAt: new Date(active).toISOString(), ...(folder ? { folder } : {}), unsent: true as const }));
      return [...mine.reverse(), ...list];
    },
    /** Writes down now what is still to be. Whether all of it is. */
    async settle() {
      for (const chat of [...timers.keys(), ...failed]) write(chat);
      while (going) await going;
      return failed.size === 0;
    },
  };
}
