"use client";

// THE WEB'S CHAT: the shared panel (`chat-panel-view.tsx`) with what only the web has — the session, the project's
// notices, the cards that navigate the workspace and the photo picker. Len Desktop mounts the same panel with its own
// host (`chat-host.tsx`), so whatever needs Next stays in this file.
import { useMemo } from "react";
import { useSession } from "next-auth/react";
import { useSearchParams } from "next/navigation";

import { ReplaceAssetModal } from "../replace-asset-modal";
import { ToolSuggestionCards } from "../tools/tool-suggestion-card";
import { ChatHostProvider, type ChatHost, type NoticesProps, type WebParts } from "./chat-host";
import { ChatPanelView, type NewChatPanelProps } from "./chat-panel-view";
import { ProjectNotices } from "./project-notices";

export { EmptyState, type EmptyContent, type NewChatPanelProps } from "./chat-panel-view";

function Notices(props: NoticesProps) {
  return <ProjectNotices {...props} card={useSearchParams()?.get("card") ?? null} />;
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
