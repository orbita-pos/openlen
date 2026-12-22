"use client";

// WHERE THE CHAT RUNS. The panel (`chat-panel-view.tsx`) is one; what surrounds it changes: the web gives it the
// session, the project's notices and the cards that navigate the workspace, and Len Desktop gives it a local agent.
// Nothing here imports Next, so the desktop bundle doesn't either: the web's parts arrive from `new-chat-panel.tsx`.
import { createContext, useContext, type ComponentType, type ReactNode } from "react";

import type { ReplaceAssetModal } from "../replace-asset-modal";
import type { LocalHistory, LocalRuntime } from "./runtime/types";
import type { AgentChat } from "./use-agent-chat";
import type { ChatSessionsListProps } from "./chat-sessions-list";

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

/** What a local host's own bar shows and moves of the open conversation. */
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
}

export type ChatHost =
  | { readonly kind: "web"; readonly person: string | null | undefined; readonly parts: WebParts }
  | {
      /** No server behind: whatever needs one is not offered, and nothing is asked over the network. */
      readonly kind: "local";
      readonly runtime: LocalRuntime;
      /** Without it there is one conversation, in memory. */
      readonly history?: LocalHistory;
      /** Over the conversation: what the person has to do before the agent can work. */
      readonly notice?: ReactNode;
      /** Instead of the chat's header, for a host whose window has a bar of its own. */
      readonly Bar?: ComponentType<LocalBarProps>;
      /** Instead of the «Chats» column's own content. */
      readonly Sidebar?: ComponentType<ChatSessionsListProps>;
      /** In the box to write in, before its button: how this conversation is answered. */
      readonly Tools?: ComponentType<{ readonly chat: string | null }>;
      readonly agent: {
        readonly name: string;
        readonly face: ReactNode;
        /** The heading over a permission it asks for. */
        readonly asks: string;
      };
    };

const Host = createContext<ChatHost | null>(null);
export const ChatHostProvider = Host.Provider;

/** Null outside a panel (a turn painted alone, as in its tests). */
export const useChatHost = (): ChatHost | null => useContext(Host);
