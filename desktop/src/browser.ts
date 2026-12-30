import { Channel, invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import type { ChatRef, Kind } from "./family";
import type { Shown } from "./files";
import type { Call } from "./folders";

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
export interface Taken { readonly url: string; readonly kind: string; readonly name: string; readonly text: string; readonly open: string; readonly path: string; readonly secret: boolean; readonly image: Shown | null }
/** `browser.rs`'s Spot. */
export interface Spot { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly ratio: number }
export type Drive = { readonly do: "go"; readonly to: string } | { readonly do: "back" | "forward" | "close" | "new" | "reopen" } | { readonly do: "turn"; readonly back: boolean } | { readonly do: "select" | "shut" | "others"; readonly tab: number } | { readonly do: "move"; readonly tab: number; readonly to: number } | { readonly do: "mute"; readonly tab: number; readonly on: boolean } | { readonly do: "reload"; readonly all?: boolean } | { readonly do: "size"; readonly size: readonly [number, number] | null };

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
  /** How many times the person asked, from the page, to write where to go. */
  readonly writes: number;
}
/** `here.rs`'s Here: a page running on this computer. */
export interface Here { readonly port: number; readonly title: string }
const NEW: Tab = { tabs: [], front: 0, page: null, closed: false, shown: false, acting: false, fresh: false, pointing: false, writes: 0 };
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
    /** What is there, as the part of the picture it takes; after moving the page that much, with `scroll`. */
    under: (kind: Kind, chat: string, at: At, scroll?: number) => call<Box | null>("point_browser", { agent: kind, chat, at, ...(scroll === undefined ? {} : { scroll }) }),
    take: (kind: Kind, chat: string, at: At, name: string) => call<Taken>("take_from_browser", { agent: kind, chat, at, name }),
    clear() {
      localStorage.removeItem(WENT);
      return call<void>("clear_browser");
    },
    outside: (url: string) => call<void>("open_outside", { url }).catch(() => {}),
  };
}
export type Browsers = ReturnType<typeof createBrowsers>;

/** As it goes to the box, where the person writes what they want of it. Whatever is the page's is quoted. */
export function sayTaken({ url, kind, name, text, open, path, image, secret }: Taken, words: { readonly intro: string; readonly page: string; readonly hidden: string }) {
  const says = [url, `${kind}${name ? ` «${name}»` : ""}`, open, path, ...(text && text !== name ? [text] : [])];
  return [`${words.intro}${image ? "" : secret ? ` ${words.hidden}` : ""}`, words.page, ...says.map((line) => `> ${line.replace(/\s+/g, " ")}`), "", ""].join("\n");
}

const still = () => () => {};
export const useBrowser = (browsers: Browsers | undefined, kind: Kind, chat: string | null): Tab => useSyncExternalStore(browsers?.listen ?? still, () => browsers?.of(kind, chat) ?? NEW);
