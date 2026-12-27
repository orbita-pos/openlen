import type { Left } from "./copies";
import type { Call } from "./folders";

/** `joins.rs`'s Closing: how the copy a chat works in stands before the branch it came from. */
export interface Closing {
  readonly folder: string;
  readonly branch: string;
  readonly onto: string | null;
  readonly on: string | null;
  readonly remote: boolean;
  readonly state: string;
  readonly commits: number;
  readonly files: number;
  readonly names: readonly string[];
  readonly all: number;
  readonly seen: string;
}

/** Why it couldn't be, and what git said of it. */
export interface Failure {
  readonly code: string;
  readonly detail: string | null;
}

const failure = (why: unknown): Failure => {
  const [code, detail] = Array.isArray(why) ? (why as readonly unknown[]) : [why];
  return { code: typeof code === "string" ? code : "unknown", detail: typeof detail === "string" ? detail : null };
};
const tried = (does: Promise<unknown>) => does.then(() => null, failure);

export function createClosings(call: Call) {
  return {
    /** Null: it works in no copy. */
    read: (chat: string) => call<Closing | null | undefined>("read_closing", { id: chat }).then((c) => c ?? null, () => null),
    /** `seen`: what the person was shown. Null when it went well. */
    bring: (chat: string, seen: string) => tried(call("bring_copy", { id: chat, seen })),
    left: (chat: string) => call<Left | null | undefined>("read_copy", { id: chat }).then((l) => l ?? null, () => null),
    remove: (chat: string) => tried(call("delete_copy", { id: chat })),
  };
}
export type Closings = ReturnType<typeof createClosings>;
