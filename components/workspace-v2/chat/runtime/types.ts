import type { AttachedFile } from "@/lib/projects/chat-files";
import type { StoredChatTurn } from "@/lib/projects/types";
import type { QuestionAnswer, UserQuestion } from "@/lib/agent/ask-user-question";
import type { TodoItem } from "@/lib/agent/todo-list";
import type { DeliveredFile } from "@/lib/agent/skills/present";
import type { LocalStep } from "../local-steps";
import type { EarlierPart } from "../chat-host";
import type { ChatSessionView } from "../use-chat-sessions";

export type Key = { threadId: string; runId: string; projectId: string };

export interface PermissionAsked {
  readonly id: string;
  /** What it would do, in the agent's words. */
  readonly title?: string;
  readonly detail?: string | null;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  /** It isn't a permission: the agent asks these, and is answered with `answer` and what was said, or `skip`. */
  readonly questions?: readonly UserQuestion[];
}

/** The person's answer. `answers`, when it was a question. */
export type Decide = (id: string, optionId: string, answers?: readonly QuestionAnswer[]) => Promise<void>;

export type Activity =
  | ({ kind: "tool" } & LocalStep)
  | ({ kind: "permission" } & PermissionAsked)
  /** That permission no longer waits for anybody. */
  | { kind: "settled"; id: string };

/** What another chat said, that came with a message. */
export interface LocalPeer {
  /** Its agent. */
  readonly of: LocalRuntime["kind"];
  readonly id: string;
  readonly title: string;
  /** `app`: Len Desktop itself, about something the person asked it for. */
  readonly kind: "brief" | "report" | "message" | "app";
  readonly text: string;
}

export type LocalEvent =
  /** The turn begins with what those chats said. */
  | { kind: "from"; peers: readonly LocalPeer[] }
  | { kind: "delta"; text: string }
  | Activity
  /** Every file it has given the person in this turn. */
  | { kind: "delivered"; files: readonly DeliveredFile[] }
  /** The agent's list of things to do, whole each time. */
  | { kind: "tasks"; tasks: readonly TodoItem[] }
  | { kind: "end"; reason: "ok" | "cancelled" | "failed" | "limit"; message?: string; /** It never began, and there is nothing to say of it. */ nothing?: true };

export interface Run {
  events: AsyncIterable<LocalEvent>;
  cancel(): Promise<void>;
  /** Something more, while it works. False when it can't be taken in now: it is for another message. */
  add?(text: string, files: readonly string[], mentions?: readonly string[]): Promise<boolean>;
  decide: Decide;
}

/** What is written and attached, and hasn't been sent. */
export interface LocalBox {
  readonly draft: string;
  readonly files: readonly AttachedFile[];
  readonly images: readonly { readonly url: string; readonly alt?: string }[];
}

/** The conversations a local host keeps by itself. */
export interface LocalHistory {
  /** The latest first. */
  list(): Promise<readonly { readonly id: string; readonly title: string; readonly lastActiveAt: string; readonly note?: string; /** The folder the person chose for it. */ readonly folder?: string; /** Its first message hasn't gone out: only its view has it. */ readonly unsent?: true; /** The chat that opened it, and what it has to say until it is opened. */ readonly parentId?: string; readonly state?: ChatSessionView["state"] }[]>;
  read(id: string): Promise<StoredChatTurn[]>;
  /** What was said before that one, the oldest first. Asked for before `read`. */
  earlier?(id: string): Promise<readonly EarlierPart[]>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<"ok" | "busy" | "error">;
  /** The conversation on screen is this one now. */
  onOpen?(id: string): void;
  /** What was left in its box when the host closed. Null: nothing, or it has been on screen since. */
  box?(id: string): Promise<LocalBox | null>;
  /** What its box holds now and hasn't been sent, for the host to keep. Null: nothing. */
  keepBox?(id: string, box: LocalBox | null): void;
}

/** A file the person attached, still on their computer. */
export interface LocalFile {
  /** What the host knows it by; a picture's is also what paints it. */
  readonly url: string;
  readonly name: string;
  readonly size: number;
  readonly image: boolean;
}

export interface LocalFiles {
  /** The system's own window to choose them. */
  pick(): Promise<readonly LocalFile[]>;
  paste(chat: string, file: File): Promise<LocalFile>;
  /** Hears what is dragged over the window, and what is dropped. */
  onDrag(listener: (drag: "over" | "out" | readonly LocalFile[]) => void): () => void;
}

/** What the agent of a chat gives for the box's `/` and `@`. Both are asked for when the person types them. */
export interface LocalMenus {
  listen(listener: () => void): () => void;
  /** Undefined until they are known. The same list until it changes. */
  commands(chat: string): readonly { readonly name: string; readonly description: string; readonly insert?: string }[] | undefined;
  /** It is on its way for the first time. */
  searching(chat: string): boolean;
  askCommands(chat: string): void;
  /** The files and folders it can be told to look at, from the chat's folder. A folder ends in `/`. */
  files(chat: string): readonly string[];
  askFiles(chat: string): void;
  readonly words: { readonly commands: string; readonly searching: string };
}

/** Optional desktop port. The web host never imports the native implementation. */
export interface LocalRuntime {
  kind: "claude" | "codex" | "gemini" | "opencode" | "len";
  /** `files` are the addresses of the `LocalFile`s that go with it; `mentions`, what its text says with an `@`. */
  start(key: Key, text: string, files?: readonly string[], mentions?: readonly string[], /** Instead of a message of the person's: what the host has for that chat. */ delivery?: string): Run;
}
