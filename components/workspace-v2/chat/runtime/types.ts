import type { StoredChatTurn } from "@/lib/projects/types";

export type Key = { threadId: string; runId: string; projectId: string };

export interface PermissionAsked {
  readonly id: string;
  /** What it would do, in the agent's words. */
  readonly title?: string;
  readonly detail?: string | null;
  readonly options: readonly { readonly id: string; readonly label: string }[];
}

export type Activity =
  | { kind: "tool"; id: string; label: string; state: "running" | "done" | "failed" }
  | ({ kind: "permission" } & PermissionAsked)
  /** That permission no longer waits for anybody. */
  | { kind: "settled"; id: string };

export type LocalEvent =
  | { kind: "delta"; text: string }
  | Activity
  | { kind: "end"; reason: "ok" | "cancelled" | "failed" | "limit"; message?: string };

export interface Run {
  events: AsyncIterable<LocalEvent>;
  cancel(): Promise<void>;
  decide(id: string, optionId: string): Promise<void>;
}

/** The conversations a local host keeps by itself. */
export interface LocalHistory {
  /** The latest first. */
  list(): Promise<readonly { readonly id: string; readonly title: string; readonly lastActiveAt: string }[]>;
  read(id: string): Promise<StoredChatTurn[]>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<"ok" | "busy" | "error">;
  /** The conversation on screen is this one now. */
  onOpen?(id: string): void;
}

/** Optional desktop port. The web host never imports the native implementation. */
export interface LocalRuntime {
  kind: "claude";
  start(key: Key, text: string): Run;
}
