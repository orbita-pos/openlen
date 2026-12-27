import { Channel, invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import type { ChatRef } from "./family";
import type { Call } from "./folders";

/** `uploads.rs`'s Card: a folder that an agent asks to put in the person's OpenLen. Nothing leaves until it is pressed. */
export interface Upload {
  readonly id: string;
  readonly from: ChatRef;
  readonly run: string;
  readonly title: string;
  readonly folder: string;
  readonly files: readonly string[];
  readonly count: number;
  readonly bytes: number;
  readonly left: readonly { readonly path: string; readonly why: "secret" | "unused" | "link" | "ignored" | "made" }[];
  readonly left_count: number;
  readonly open: readonly string[];
  readonly project: { readonly id: string; readonly title: string; readonly subdomain: string | null } | null;
  readonly change: { readonly added: readonly string[]; readonly changed: readonly string[]; readonly gone: readonly string[]; readonly kept: readonly string[] };
  readonly clash: Readonly<Record<string, string | null>>;
  readonly joined: boolean;
  readonly passed: boolean;
  readonly errors: readonly string[];
  readonly suggested: string;
  readonly address: string | null;
  readonly state: "waiting" | "sending" | "clash" | "up" | "failed" | "published" | "dismissed" | "expired";
  readonly trouble: string | null;
  readonly made: number;
}
export type Act = "up" | "replace" | "join" | "fix" | "new" | "published" | "dismiss";

/** What goes up, and when, is Rust's: this shows its cards and says what was pressed. */
export function createUploads(call: Call = invoke) {
  let cards: ReadonlyMap<string, Upload> = new Map();
  const listeners = new Set<() => void>();
  const put = (card: Upload) => {
    cards = new Map(cards).set(card.id, card);
    for (const listener of listeners) listener();
  };
  const news = new Channel<Upload>();
  news.onmessage = put;
  // Without it nothing is uploaded: the conversations go on.
  void call("watch_uploads", { news }).catch(() => {});
  return {
    cards: () => cards,
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    /** Rejects with a code. `said`: the name it was given, or where it is published. */
    async press(id: string, act: Act, said?: string) {
      put(await call<Upload>("press_upload", { id, act, said: said ?? null }));
    },
    signIn: (locale: string) => call("sign_in_len", { locale }),
    /** Its draft, in the person's browser. */
    see: (project: string, locale: string) => call("open_len", { path: `/${locale}/new?project=${encodeURIComponent(project)}` }),
  };
}
export type Uploads = ReturnType<typeof createUploads>;

export const useUploads = (uploads: Uploads) => useSyncExternalStore(uploads.listen, uploads.cards);
