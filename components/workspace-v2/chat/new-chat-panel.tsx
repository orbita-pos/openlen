"use client";

// THE WEB'S CHAT: the shared panel (`chat-panel-view.tsx`) with what only the web has — the session, the project's
// notices, the cards that navigate the workspace and the photo picker. Len Desktop mounts the same panel with its own
// host (`chat-host.tsx`), so whatever needs Next stays in this file.
import { useMemo } from "react";
import { useSession } from "next-auth/react";

import { LenWatchBanner } from "../len-watch/len-watch-banner";
import { ReplaceAssetModal } from "../replace-asset-modal";
import { ToolSuggestionCards } from "../tools/tool-suggestion-card";
import { AbDecisionCards } from "./ab-decision-cards";
import { AssistantRequestCards } from "./assistant-request-cards";
import { ChatHostProvider, type ChatHost, type NoticesProps, type WebParts } from "./chat-host";
import { ChatPanelView, type NewChatPanelProps } from "./chat-panel-view";
import { EventCards } from "./event-cards";

export { EmptyState, type EmptyContent, type NewChatPanelProps } from "./chat-panel-view";

function Notices({ projectId, soloLectura, busy, onOpenPublish, onFollowTurn }: NoticesProps) {
  return (
    <>
      {/* Len Watch (spec local 2026-10-30-len-watch): the published site isn't loading. */}
      <LenWatchBanner projectId={projectId} soloLectura={soloLectura} onOpenPublish={onOpenPublish} />
      {/* «Len que avisa» (spec local 2026-11-03-len-que-avisa): what a task's judge decided the owner should hear.
          «Hazlo» starts its turn on the server; here it is painted running and followed, like a code thread's. */}
      <EventCards projectId={projectId} soloLectura={soloLectura} busy={busy} onFollowTurn={onFollowTurn} />
      {/* What her visitors asked for and she couldn't do (spec local 2026-11-06-asistente-propio, §4.6.1): only in Len's chat. */}
      <AssistantRequestCards projectId={projectId} soloLectura={soloLectura} busy={busy} onFollowTurn={onFollowTurn} />
      {/* Edge A/B Testing (Plan 3): drafts to compare/launch and ready verdicts directly in Len's chat. */}
      <AbDecisionCards projectId={projectId} soloLectura={soloLectura} busy={busy} />
    </>
  );
}

const PARTS: WebParts = { Notices, ToolCards: ToolSuggestionCards, AssetPicker: ReplaceAssetModal };

export function NewChatPanel(props: NewChatPanelProps) {
  // Without a project there is no conversation and no session to read.
  if (!props.flatProjectId || !props.onFlatHtmlUpdate) return <ChatPanelView {...props} />;
  return <WebChat {...props} />;
}

function WebChat(props: NewChatPanelProps) {
  const { data: session } = useSession();
  const person = session?.user?.name?.trim() || session?.user?.email;
  const host = useMemo<ChatHost>(() => ({ kind: "web", person, parts: PARTS }), [person]);
  return (
    <ChatHostProvider value={host}>
      <ChatPanelView {...props} />
    </ChatHostProvider>
  );
}
