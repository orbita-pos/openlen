import { Channel, invoke } from "@tauri-apps/api/core";
import { createContext, useSyncExternalStore } from "react";
import type { Call } from "./folders";
import type { DesktopText } from "./text";

/** `updates.rs`'s Shown. */
export interface Update {
  /** There is a place where its new versions are published. */
  readonly able: boolean;
  readonly version: string;
  /** Looks by itself. */
  readonly on: boolean;
  readonly state: "still" | "looking" | "bringing" | "ready" | "putting";
  readonly next: string | null;
  readonly looked: boolean;
  /** Why it couldn't be known, the last time the person asked. */
  readonly trouble: string | null;
}
/** What closing the app now would lose. */
export type Loss = "working" | "terminal" | "unsent";
export type UpdateWords = DesktopText["own"]["updates"];

/** Something written or attached and not sent in a chat, also in those out of sight, whose box nobody keeps. */
export const isUnsent = () => document.querySelector("[data-box-filled]") !== null;

/** It is Rust that looks, brings and puts them: this says how it stands and what the person pressed. */
/** `settle`: writes down what is in the boxes that are kept. Whether it could. */
export function createUpdates(words: UpdateWords, call: Call = invoke, settle: () => Promise<boolean> = async () => true) {
  let now: Update | null = null;
  const listeners = new Set<() => void>();
  const news = new Channel<Update>();
  news.onmessage = (update) => {
    now = update;
    for (const listener of listeners) listener();
  };
  // Without it the app is as it is.
  void call("watch_updates", { news }).catch(() => {});
  return {
    words,
    now: () => now,
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    look: () => call<void>("look_for_update"),
    /** Rejects with a code. */
    turn: (on: boolean) => call<void>("turn_updates", { on }),
    async losses(): Promise<readonly Loss[]> {
      const { working, terminal } = await call<{ working: boolean; terminal: boolean }>("read_going_on");
      return [...(working ? ["working" as const] : []), ...(terminal ? ["terminal" as const] : []), ...(!(await settle()) || isUnsent() ? ["unsent" as const] : [])];
    },
    /** The app closes and opens again. Rejects with a code. */
    put: () => call<void>("put_update"),
  };
}
export type Updates = ReturnType<typeof createUpdates>;

export const UpdatesContext = createContext<Updates | null>(null);
const still = () => () => {};
const none = () => null;
export const useUpdate = (updates: Updates | null) => useSyncExternalStore(updates?.listen ?? still, updates?.now ?? none);
