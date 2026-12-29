"use client";

// THE PROJECT'S NOTICES over Len's chat, on the web and in Len Desktop. Nothing here knows the address bar or the
// workspace: whoever mounts it says which card the address names and where what isn't done in the chat is done.
import { LenWatchBanner } from "../len-watch/len-watch-banner";
import { AbDecisionCards } from "./ab-decision-cards";
import { AssistantRequestCards } from "./assistant-request-cards";
import type { NoticesProps } from "./chat-host";
import { EventCards } from "./event-cards";

export function ProjectNotices({ projectId, soloLectura, busy, onOpenPublish, onFollowTurn, card = null, onCompare }: NoticesProps & {
  /** The card a notice's link names (`?card=<id>`): it is lit up. */
  readonly card?: string | null;
  /** Where an A/B draft is compared and launched. Absent: over the chat itself. */
  readonly onCompare?: () => void;
}) {
  return (
    <>
      {/* Len Watch (spec local 2026-10-30-len-watch): the published site isn't loading. */}
      <LenWatchBanner projectId={projectId} soloLectura={soloLectura} onOpenPublish={onOpenPublish} />
      {/* «Len que avisa» (spec local 2026-11-03-len-que-avisa): what a task's judge decided the owner should hear.
          «Hazlo» starts its turn on the server; here it is painted running and followed, like a code thread's. */}
      <EventCards projectId={projectId} soloLectura={soloLectura} busy={busy} highlight={card} onFollowTurn={onFollowTurn} />
      {/* What her visitors asked for and she couldn't do (spec local 2026-11-06-asistente-propio, §4.6.1): only in Len's chat. */}
      <AssistantRequestCards projectId={projectId} soloLectura={soloLectura} busy={busy} highlight={card} onFollowTurn={onFollowTurn} />
      {/* Edge A/B Testing (Plan 3): drafts to compare/launch and ready verdicts directly in Len's chat. */}
      <AbDecisionCards projectId={projectId} soloLectura={soloLectura} busy={busy} onCompare={onCompare} />
    </>
  );
}
