import { Channel, invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import type { ChatRef, Kind } from "./family";
import type { Shown } from "./files";
import type { Call } from "./folders";
import type { DesktopText } from "./text";

/** `browser.rs`'s Page. */
export interface Page {
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly back: boolean;
  readonly forward: boolean;
  readonly size: readonly [number, number] | null;
  /** Something in it is sounding, or would be if it weren't silenced. */
  readonly sound: boolean;
  readonly muted: boolean;
}
/** `browser.rs`'s Leaf: one of the tabs of a chat's browser. */
export interface Leaf extends Page {
  readonly id: number;
  /** The agent is at it. */
  readonly acting: boolean;
}
type News = { readonly kind: "tabs"; readonly chat: ChatRef; readonly turn: number; readonly tabs: readonly Leaf[]; readonly front: number; readonly closed: boolean } | { readonly kind: "opened"; readonly chat: ChatRef } | { readonly kind: "acting"; readonly chat: ChatRef; readonly on: boolean } | { readonly kind: "point" | "address"; readonly chat: ChatRef };
/** `browser.rs`'s At: a place in the page's picture, from 0 to 1. */
export interface At { readonly x: number; readonly y: number }
export type Box = readonly [x: number, y: number, width: number, height: number];
/** `commands.rs`'s Taken: what the person pointed at. All of it is the page's. */
/** `browser.rs`'s Seen: where that is in the page, in its own points, and the part of the page that is seen. */
export interface Seen { readonly id: string; readonly px: Box; readonly view: Box }
export interface Taken { readonly seen: Seen; readonly url: string; readonly kind: string; readonly name: string; readonly text: string; readonly open: string; readonly path: string; readonly secret: boolean; readonly image: Shown | null }
/** `browser.rs`'s Spot. */
export interface Spot { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly ratio: number }
export type Drive = { readonly do: "go"; readonly to: string } | { readonly do: "back" | "forward" | "close" | "new" | "reopen" } | { readonly do: "turn"; readonly back: boolean } | { readonly do: "select" | "shut" | "others"; readonly tab: number } | { readonly do: "move"; readonly tab: number; readonly to: number } | { readonly do: "mute"; readonly tab: number; readonly on: boolean } | { readonly do: "reload"; readonly all?: boolean } | { readonly do: "size"; readonly size: readonly [number, number] | null };

/** How far one is from the other, in the page's points. */
export type Gap = { readonly how: "apart"; readonly across?: number; readonly down?: number } | { readonly how: "inside"; readonly top: number; readonly right: number; readonly bottom: number; readonly left: number } | { readonly how: "over" };
/** Something the person says of what is in the page; with `to`, of how far they are. */
export interface Note { readonly what: Taken; readonly to?: Taken; readonly gap?: Gap; readonly text: string }
/** `at`: the one it was. */
export type Draft = Note & { readonly at?: number };
/** Two boxes of the page. */
export function gapOf([ax, ay, aw, ah]: Box, [bx, by, bw, bh]: Box): Gap {
  const round = (n: number) => Math.round(n * 10) / 10;
  const between = (a: number, along: number, b: number, long: number) => {
    const gap = Math.max(b - (a + along), a - (b + long));
    return gap >= 0 ? round(gap) : undefined;
  };
  const [across, down] = [between(ax, aw, bx, bw), between(ay, ah, by, bh)];
  if (across !== undefined || down !== undefined) return { how: "apart", ...(across === undefined ? {} : { across }), ...(down === undefined ? {} : { down }) };
  const sides = [by - ay, ax + aw - bx - bw, ay + ah - by - bh, bx - ax].map(round) as [number, number, number, number];
  const whole = sides.every((n) => n >= 0) ? sides : sides.every((n) => n <= 0) ? sides.map((n) => Math.abs(n)) as typeof sides : null;
  return whole ? { how: "inside", top: whole[0], right: whole[1], bottom: whole[2], left: whole[3] } : { how: "over" };
}

/** A chat's browser, as the window shows it. */
export interface Tab {
  readonly tabs: readonly Leaf[];
  /** The one in front, and its page. */
  readonly front: number;
  readonly page: Page | null;
  /** There is one to open again. */
  readonly closed: boolean;
  readonly shown: boolean;
  /** Its agent is at it. */
  readonly acting: boolean;
  /** There is something in it that hasn't been seen. */
  readonly fresh: boolean;
  /** The person is choosing something of the page to speak of it. */
  readonly pointing: boolean;
  /** What they have said of the page, until it goes to the chat. */
  readonly notes: readonly Note[];
  /** The one being written. */
  readonly draft: Draft | null;
  /** How many times the person asked, from the page, to write where to go. */
  readonly writes: number;
}
/** `here.rs`'s Here: a page running on this computer. */
export interface Here { readonly port: number; readonly title: string }
const NEW: Tab = { tabs: [], front: 0, page: null, closed: false, shown: false, acting: false, fresh: false, pointing: false, notes: [], draft: null, writes: 0 };
export const isBlank = (page: Page | null) => !page?.url || page.url === "about:blank";

/** Where the person went by writing it, the last one first. Only here, and without what comes after the path: it can carry keys. */
const WENT = "len:browser-went";
function went(): readonly string[] {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(WENT) ?? "[]");
    return Array.isArray(all) ? all.filter((one) => typeof one === "string") : [];
  } catch { return []; }
}
function keepWent(url: string) {
  if (!/^https?:/.test(url)) return;
  const { origin, pathname } = new URL(url);
  const one = origin + pathname;
  try { localStorage.setItem(WENT, JSON.stringify([one, ...went().filter((u) => u !== one)].slice(0, 100))); } catch { /* It is only a help. */ }
}
/** As people write it. */
export const plainly = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/^([^/]+)\/$/, "$1");
/** Those that go with what is written: first the ones that begin so. */
export function wentLike(text: string, most = 6): readonly string[] {
  const wanted = plainly(text.trim().toLowerCase());
  const all = went().filter((u) => plainly(u).toLowerCase().includes(wanted));
  const begins = (u: string) => plainly(u).toLowerCase().startsWith(wanted);
  return [...all.filter(begins), ...all.filter((u) => !begins(u))].slice(0, most);
}

/** One browser for each chat. The pages are Rust's and are painted over this window: here is where they go and what is around them. */
export function createBrowsers(call: Call = invoke) {
  const tabs = new Map<string, Tab>();
  /** Opened by itself or closed by the person: from then on it is theirs to open. */
  const decided = new Set<string>();
  const listeners = new Set<() => void>();
  let front: { readonly name: string; readonly free: boolean } | null = null;
  const nameOf = (of: Kind, id: string) => `${of}:${id}`;
  const get = (name: string) => tabs.get(name) ?? NEW;
  const put = (name: string, tab: Partial<Tab>) => {
    tabs.set(name, { ...get(name), ...tab });
    for (const listener of listeners) listener();
  };
  const point = (name: string, on: boolean) => {
    const { page, shown, acting, pointing } = get(name);
    const may = on && shown && !acting && !isBlank(page);
    if (may !== pointing) put(name, { pointing: may });
  };
  /** What was told before may arrive later. */
  const turns = new Map<string, number>();
  const news = new Channel<News>();
  news.onmessage = (one) => {
    const name = nameOf(one.chat.of, one.chat.id);
    // What was being looked at isn't there any more.
    if (one.kind === "tabs") {
      if (one.turn < (turns.get(name) ?? 0)) return;
      turns.set(name, one.turn);
      const { tabs, front, closed } = one;
      const page = tabs.find((t) => t.id === front) ?? null;
      const was = get(name);
      return put(name, { tabs, front, closed, page, ...(front === was.front && page?.url === was.page?.url ? {} : { pointing: false }) });
    }
    if (one.kind === "acting") return put(name, { acting: one.on, ...(one.on ? { pointing: false } : {}) });
    if (one.kind === "point") return point(name, !get(name).pointing);
    if (one.kind === "address") return put(name, { writes: get(name).writes + 1, pointing: false });
    if (get(name).shown) return;
    if (front?.name !== name || !front.free || decided.has(name)) return put(name, { fresh: true });
    decided.add(name);
    put(name, { shown: true });
  };
  void call("watch_browser", { news }).catch(() => {});

  // One at a time: two calls on their way at once can arrive in the other order.
  let wanted = "";
  let sent = "";
  let sending = false;
  const send = async () => {
    if (sending) return;
    sending = true;
    while (sent !== wanted) {
      sent = wanted;
      await call("place_browser", JSON.parse(sent) as Record<string, unknown>).catch(() => {});
    }
    sending = false;
  };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    of: (kind: Kind, chat: string | null) => (chat === null ? NEW : get(nameOf(kind, chat))),
    /** Which chat is on screen, and whether there is room beside it for a page that opens by itself. */
    front(kind: Kind, chat: string, free: boolean) {
      const mine = { name: nameOf(kind, chat), free };
      front = mine;
      return () => { if (front === mine) front = null; };
    },
    show(kind: Kind, chat: string, shown: boolean) {
      const name = nameOf(kind, chat);
      decided.add(name);
      put(name, { shown, fresh: false, pointing: false });
    },
    /** Where that chat's page is painted; without a place, nowhere. */
    place(kind: Kind, chat: string, spot: Spot | null) {
      wanted = JSON.stringify({ agent: kind, chat, ...(spot ? { spot } : {}) });
      void send();
    },
    async drive(kind: Kind, chat: string, drive: Drive) {
      const place = await call<string | null>("drive_browser", { agent: kind, chat, drive });
      if (place) keepWent(place);
    },
    /** What is running on this computer. */
    here: () => call<readonly Here[] | null>("pages_here").then((all) => all ?? [], () => []),
    /** Asks the person where to keep how the page looks. */
    save: (kind: Kind, chat: string, name: string) => call<boolean>("save_browser_picture", { agent: kind, chat, name }),
    picture: (kind: Kind, chat: string) => call<string | null>("picture_browser", { agent: kind, chat }).catch(() => null),
    point: (kind: Kind, chat: string, on: boolean) => point(nameOf(kind, chat), on),
    /** Keeps the notes or the one being written, also with the panel closed. */
    note: (kind: Kind, chat: string, what: Partial<Pick<Tab, "notes" | "draft">>) => put(nameOf(kind, chat), what),
    /** The one being written is one more, or the one it was. */
    keep(kind: Kind, chat: string) {
      const { notes, draft } = get(nameOf(kind, chat));
      if (!draft) return notes;
      const { at = notes.length, ...note } = draft;
      const all = [...notes.slice(0, at), note, ...notes.slice(at + 1)];
      put(nameOf(kind, chat), { notes: all, draft: null });
      return all;
    },
    /** Where those are now; null for what isn't there. */
    where: (kind: Kind, chat: string, ids: readonly string[]) => call<readonly (Seen | null)[] | null>("find_in_browser", { agent: kind, chat, ids }).then((all) => all ?? [], () => []),
    /** What is there; after moving the page that much, with `scroll`. */
    under: (kind: Kind, chat: string, at: At, scroll?: number) => call<Seen | null>("point_browser", { agent: kind, chat, at, ...(scroll === undefined ? {} : { scroll }) }),
    take: (kind: Kind, chat: string, at: At, name: string) => call<Taken>("take_from_browser", { agent: kind, chat, at, name }),
    clear() {
      localStorage.removeItem(WENT);
      return call<void>("clear_browser");
    },
    /** Where the agents may be without asking. */
    sites: () => call<Sites>("browser_sites"),
    forbid: (host: string) => call<void>("forbid_site", { host }),
    startFresh: (on: boolean) => call<void>("start_fresh", { on }),
    outside: (url: string) => call<void>("open_outside", { url }).catch(() => {}),
  };
}
export type Browsers = ReturnType<typeof createBrowsers>;
/** `allowed.rs`'s Sites. */
export interface Sites {
  readonly all: readonly { readonly host: string; readonly until: "chat" | "app" | "always" }[];
  /** The sessions are forgotten each time the app opens. */
  readonly fresh: boolean;
}

type Words = DesktopText["own"]["browser"]["point"];
const px = (n: number) => String(Math.round(n * 10) / 10);
export const sizeOf = ({ seen }: Taken) => `${px(seen.px[2])} × ${px(seen.px[3])} px`;
export function sayGap(gap: Gap, words: Words) {
  if (gap.how === "over") return words.over;
  if (gap.how === "inside") return words.inside.replace(/\{(\w+)\}/g, (_, side: "top" | "right" | "bottom" | "left") => String(gap[side]));
  return [...(gap.across === undefined ? [] : [words.across.replace("{n}", String(gap.across))]), ...(gap.down === undefined ? [] : [words.down.replace("{n}", String(gap.down))])].join(", ");
}
const linesOf = (what: Taken) => [`${what.kind}${what.name ? ` «${what.name}»` : ""}`, sizeOf(what), what.open, what.path, ...(what.text && what.text !== what.name ? [what.text] : [])];
const quoted = (lines: readonly string[]) => lines.map((line) => `> ${line.replace(/\s+/g, " ")}`);
/** As many as a message takes. Of a distance, none: it is of two things. */
const pictured = (notes: readonly Note[]) => notes.filter((n) => n.what.image?.image && !n.to).slice(0, 4);
export const picturesOf = (notes: readonly Note[]) => pictured(notes).map((n) => n.what.image!);
/** As they go to the box, where the person writes what they want. Whatever is the page's is quoted. */
export function sayNotes(notes: readonly Note[], words: Words) {
  const [first] = notes;
  if (notes.length === 1 && !first!.text.trim() && !first!.to) {
    const { what } = first!;
    return [`${words.intro}${what.image ? "" : what.secret ? ` ${words.hidden}` : ""}`, words.page, ...quoted([what.url, ...linesOf(what)]), "", ""].join("\n");
  }
  const shown = pictured(notes);
  let url = "";
  const says = notes.flatMap((note, i) => {
    const { what, to, gap, text } = note;
    const at = shown.indexOf(note);
    const how = [text.trim(), gap ? words.between.replace("{gap}", () => sayGap(gap, words)) : "", at >= 0 ? words.picture.replace("{n}", String(at + 1)) : what.secret && !to ? words.hidden : ""].filter(Boolean);
    const place = what.url === url ? [] : [what.url];
    url = what.url;
    return ["", `${i + 1}. ${how.join("\n")}`, ...quoted([...place, ...linesOf(what)]), ...(to ? ["", ...quoted(linesOf(to))] : [])];
  });
  return [words.noted, words.quoted, ...says, "", ""].join("\n");
}

const still = () => () => {};
export const useBrowser = (browsers: Browsers | undefined, kind: Kind, chat: string | null): Tab => useSyncExternalStore(browsers?.listen ?? still, () => browsers?.of(kind, chat) ?? NEW);
