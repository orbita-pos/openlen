import { Channel, invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import type { ChatRef, Kind } from "./family";
import type { Call } from "./folders";
import type { Models, Pick } from "./models";
import type { Notices } from "./notices";
import type { DesktopText } from "./text";

/** `resumes.rs`'s Shown: a chat that a used-up plan stopped and that goes on by itself, or that couldn't at its time. */
export interface Resume {
  readonly chat: ChatRef;
  readonly title: string;
  /** When the plan is back, in milliseconds since 1970; null while it is asked. */
  readonly at: number | null;
  readonly state: "waiting" | "late" | "closed" | "failed";
  readonly pick: { readonly [K in keyof Pick]?: Pick[K] | null };
}
export type ResumeWords = DesktopText["own"]["resume"];

/** `resumes.rs`'s FAR. */
const FAR = 24 * 3_600_000;
/** Whether there is a time to wait for, and it is near. */
export function isSoon(resets: string | number | null, now = Date.now()) {
  if (resets === null) return false;
  const at = new Date(typeof resets === "number" ? resets * 1000 : resets).getTime();
  return at > now && at <= now + FAR;
}

const NONE: readonly Resume[] = [];

/** When they go on, and whether they still can, is Rust's: this says which one was ticked and shows how it stands. */
export function createResumes(words: ResumeWords, notices?: Notices, call: Call = invoke) {
  let all = NONE;
  const listeners = new Set<() => void>();
  const news = new Channel<readonly Resume[]>();
  news.onmessage = (now) => {
    const before = all;
    all = now;
    for (const { chat, title, state } of now) {
      if (state === "waiting" || before.some((r) => r.chat.id === chat.id && r.chat.of === chat.of && r.state === state)) continue;
      notices?.missed({ kind: chat.of, chat: chat.id }, title, words[state]);
    }
    for (const listener of listeners) listener();
  };
  // Without it no chat goes on by itself: the conversations are as always.
  void call("watch_resumes", { news }).catch(() => {});
  /** As that chat is now: it goes on like that. */
  const how = (chat: string, models: Models | undefined) => {
    const choice = models?.pickOf(chat) ?? {};
    const id = models?.of(chat) ?? null;
    const name = models?.offer()?.models.find((m) => m.id === id)?.name;
    return { choice, names: [id, name].filter((n): n is string => typeof n === "string") };
  };
  const off = (agent: Kind, id: string) => call<void>("wait_for_plan", { agent, id, on: false });
  return {
    all: () => all,
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    /** Rejects with a code. */
    on: (agent: Kind, id: string, models?: Models) => call<void>("wait_for_plan", { agent, id, on: true, ...how(id, models) }),
    off,
    now: (agent: Kind, id: string, models?: Models) => call<void>("resume_now", { agent, id, ...how(id, models) }),
    /** Those that were changed since: another model has another plan, and what the person allowed may be less. */
    check(agent: Kind, models: Models) {
      for (const { chat, pick, state } of all) {
        if (chat.of !== agent || state !== "waiting") continue;
        const now = models.pickOf(chat.id);
        const same = (["model", "effort", "mode"] as const).every((k) => (now[k] ?? null) === (pick[k] ?? null));
        if (!same) void off(agent, chat.id).catch(() => {});
      }
    },
  };
}
export type Resumes = ReturnType<typeof createResumes>;

const none = () => NONE;
const still = () => () => {};
export const useResume = (resumes: Resumes | undefined, agent: Kind, chat: string | null): Resume | null =>
  useSyncExternalStore(resumes?.listen ?? still, resumes?.all ?? none).find((r) => r.chat.of === agent && r.chat.id === chat) ?? null;
