"use client";

// WHERE THE CHAT RUNS. The panel (`chat-panel-view.tsx`) is one; what surrounds it changes: the web gives it the
// session, the project's notices and the cards that navigate the workspace, and Len Desktop gives it a local agent.
// Nothing here imports Next, so the desktop bundle doesn't either: the web's parts arrive from `new-chat-panel.tsx`.
import { createContext, useContext, type ComponentType, type ReactNode } from "react";

import type { ReplaceAssetModal } from "../replace-asset-modal";
import type { LocalHistory, LocalRuntime } from "./runtime/types";
import type { AgentChat } from "./use-agent-chat";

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
