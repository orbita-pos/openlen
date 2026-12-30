"use client";

// WHERE THE CHAT RUNS. The panel (`chat-panel-view.tsx`) is one; what surrounds it changes: the web gives it the
// session, the project's notices and the cards that navigate the workspace, and Len Desktop gives it a local agent.
// Nothing here imports Next, so the desktop bundle doesn't either: the web's parts arrive from `new-chat-panel.tsx`.
import { createContext, useContext, type ComponentType, type ReactNode } from "react";

import type { AgentAction } from "../agent-action-card";
import type { ReplaceAssetModal } from "../replace-asset-modal";
import type { AttachedFile } from "@/lib/projects/chat-files";
import type { StoredChatTurn } from "@/lib/projects/types";
import type { LocalFiles, LocalHistory, LocalMenus, LocalRuntime } from "./runtime/types";
import type { AgentChat, AttachedImage } from "./use-agent-chat";
import type { ChatSessionsListProps } from "./chat-sessions-list";
import type { ChatSessionView } from "./use-chat-sessions";

export interface NoticesProps {
  readonly projectId: string;
  readonly soloLectura: boolean;
  readonly busy: boolean;
  readonly onOpenPublish?: () => void;
  readonly onFollowTurn: AgentChat["seguirTurnoDelHilo"];
}

/** What only the web has. */
export interface WebParts {
  /** The project's notices, over the conversation (Len Watch, tasks, requests, A/B). */
  readonly Notices: ComponentType<NoticesProps>;
  /** The «Crear» cards under an answer: they navigate the workspace. */
  readonly ToolCards: ComponentType<{ projectId: string; rowId: string }>;
  readonly AssetPicker: typeof ReplaceAssetModal;
}

/** What a window's own bar shows and moves of the open conversation. */
export interface LocalBarProps {
  /** Empty until the conversation has a name. */
  readonly title: string;
  readonly chatsShown: boolean;
  /** Absent when no conversations are kept. */
  readonly onToggleChats?: () => void;
  readonly onNewChat?: () => void;
  /** Absent until the conversation is kept. */
  readonly onRename?: (title: string) => Promise<void>;
  readonly onDelete?: () => Promise<"ok" | "busy" | "error">;
  /** What the chat's header has besides that (Len's scheduled tasks). */
  readonly extra?: ReactNode;
}

/** A drag over the window, or what was dropped: `tooBig` and `failed` are the names of those that didn't come. */
export type HostDrop = "over" | "out" | { readonly files: readonly File[]; readonly tooBig: readonly string[]; readonly failed: readonly string[] };

/** What a host whose window has a bar and a side of its own puts in the panel's place. The web has neither. */
export interface HostFrame {
  /** Instead of the chat's header. */
  readonly Bar?: ComponentType<LocalBarProps>;
  /** Instead of the «Chats» column's own content. */
  readonly Sidebar?: ComponentType<ChatSessionsListProps>;
}

/** What the «+» of a local host's box opens. */
export interface LocalPlusProps {
  readonly chat: string | null;
  readonly onFiles: () => void;
  readonly onClose: () => void;
}

/** Something the host has for a chat: its turn starts by itself, wherever the person is. */
export interface LocalSend {
  readonly id: string;
  readonly chat: string;
}

/** A turn, as far as what it did. */
export interface HostTurn { readonly actions?: readonly AgentAction[] | undefined; readonly status?: string | undefined }

export interface LocalBox { readonly text: string; readonly files: readonly AttachedFile[]; readonly images: readonly AttachedImage[] }

/** What goes under that box. */
export interface LocalBelowProps {
  readonly chat: string | null;
  /** Absent when no conversations are kept. */
  readonly onNewChat?: () => void;
  /** What the box holds at that moment. `failed`: the last message, when it got no answer. */
  readonly look: () => LocalBox & { readonly begun: boolean; readonly failed?: LocalBox | undefined };
}

/** What goes under the last answer once it is whole. */
export interface LocalAfterProps {
  readonly chat: string | null;
  readonly answer: string;
}

/** What goes under the last answer when it didn't get to its end. */
export interface LocalCutProps {
  readonly chat: string | null;
  readonly turn: string;
}

/** What goes under a message of the person's. */
export interface LocalRewindProps {
  readonly chat: string | null;
  readonly turn: { readonly id: string; readonly userText: string; readonly attachedImage?: AttachedImage | undefined; readonly attachedImages?: readonly AttachedImage[] | undefined; readonly attachedFiles?: readonly AttachedFile[] | undefined };
}

/** What was said before this chat, with whoever answered then. It stays in its own chat: here it is only read. */
export interface EarlierPart {
  readonly speaker: { readonly name: string; readonly face: ReactNode };
  readonly turns: readonly StoredChatTurn[];
  /** Said in its place when it can no longer be read. */
  readonly gone: string | null;
  /** Under it: who goes on. */
  readonly line: string;
}

/** A conversation the host begins for the person: its box is filled in and nothing is sent. */
export interface LocalStart {
  readonly id: string;
  readonly draft: string;
  readonly files: readonly AttachedFile[];
  readonly images?: readonly AttachedImage[];
  /** Painted over it, the oldest first. */
  readonly earlier?: readonly EarlierPart[];
  /** `draft` goes after what the box already holds, and its files stay. */
  readonly adds?: true;
  /** Unless it holds just this: then `draft` takes its place. */
  readonly instead?: string;
  /** It isn't the new one while it hasn't begun: a new one can be opened over it. */
  readonly apart?: true;
}

/** What the host wants on screen: one that is kept, one it begins, a new one, or a new one in the place of the one there is, even if it was already new. */
export interface LocalGo {
  /** Another number is another wish. */
  readonly n: number;
  readonly to: { readonly open: string; /** Put in its box, after what there is. */ readonly add?: string; readonly instead?: string; readonly files?: readonly AttachedFile[]; readonly images?: readonly AttachedImage[] } | { readonly begin: LocalStart } | "new" | "another";
}

export type ChatHost = HostFrame & {
  /** The turns of the chat on screen, each time they change. */
  readonly onTurns?: ((turns: readonly HostTurn[]) => void) | undefined;
} & (
  | {
      readonly kind: "web";
      readonly person: string | null | undefined;
      readonly parts: WebParts;
      /** False where a side question can't be asked: it takes the web's own session. */
      readonly sideQuestions?: boolean;
      /** Opens a page in the person's browser, where this window can't open one of its own (a connector's sign-in). */
      readonly openOutside?: (url: string) => void;
      /** Shows that assistant of the person's, where the window has no address of its own to go to. */
      readonly openAssistant?: (id: string) => void;
      /** Where a window's own images can't ask for a site's logo: its address here, null when it has none. */
      readonly logoOf?: (site: string) => Promise<string | null>;
      /** Where the page itself is never told of what is dropped on its window. */
      readonly onDrops?: (hears: (now: HostDrop) => void) => () => void;
      /** The person's own agents that Len can give work to, on the computer this window is on. The web has none. */
      readonly localTeam?: {
        /** Added to what is sent to Len. */
        readonly body: () => Readonly<Record<string, unknown>>;
        readonly nameOf: (preset: string) => string;
        readonly Face: ComponentType<{ preset: string }>;
        /** Under a run's card: its task when `open`, and what it waits for from the person. */
        readonly Under: ComponentType<{ id: string; open: boolean; prompt: string | null }>;
      };
    }
  | {
      /** No server behind: whatever needs one is not offered, and nothing is asked over the network. */
      readonly kind: "local";
      readonly runtime: LocalRuntime;
      /** Without it there is one conversation, in memory. */
      readonly history?: LocalHistory;
      /** The files its agent gives. Both reject with what to tell the person. */
      readonly delivered?: {
        load(url: string): Promise<Blob>;
        /** In the folder it is in. */
        show(url: string): Promise<void>;
        readonly word: string;
      };
      /** Without them the box has no `/` nor `@`. */
      readonly menus?: LocalMenus;
      readonly go?: LocalGo | undefined;
      /** Hears that it is on screen. One that can't be opened is never told. */
      readonly onWent?: (n: number) => void;
      /** Hears the list, null until it is known, and which is open. */
      readonly onSessions?: (sessions: readonly ChatSessionView[] | null, open: string | null) => void;
      /** Each is started once. */
      readonly sends?: readonly LocalSend[];
      /** The chat that opened the one on screen. */
      readonly openedFrom?: { readonly title: string; open(): void } | null;
      /** Opens a chat that is named in this one, whoever answers it. */
      readonly onOpenChat?: (id: string) => void;
      /** Under an answer: the chats its agent proposed in it. */
      readonly Proposals?: ComponentType<{ rowId: string }>;
      /** Over the conversation: what the person has to do before the agent can work. */
      readonly notice?: ReactNode;
      /** What can be attached; without it, nothing. */
      readonly files?: LocalFiles;
      readonly Plus?: ComponentType<LocalPlusProps>;
      /** Under the box to write in: how this conversation is answered. */
      readonly Below?: ComponentType<LocalBelowProps>;
      readonly After?: ComponentType<LocalAfterProps>;
      readonly Cut?: ComponentType<LocalCutProps>;
      /** While nothing is being answered. */
      readonly Rewind?: ComponentType<LocalRewindProps>;
      /** What is written while the agent works. Without it, it stays in the box. */
      readonly later?: {
        /** Over a message that waits for the agent to finish. */
        readonly waits: string;
        readonly take: string;
        /** Said before writing, where the agent can never be corrected. */
        readonly box?: { readonly placeholder: string; readonly send: string };
      };
      readonly agent: {
        readonly name: string;
        readonly face: ReactNode;
        /** The heading over a permission it asks for. */
        readonly asks: string;
        /** The same, over a question. */
        readonly wonders?: string;
      };
    }
);

const Host = createContext<ChatHost | null>(null);
export const ChatHostProvider = Host.Provider;

/** Null outside a panel (a turn painted alone, as in its tests). */
export const useChatHost = (): ChatHost | null => useContext(Host);
