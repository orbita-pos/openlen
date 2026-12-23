"use client";

// WHAT WAS SAID BEFORE ANOTHER AGENT WENT ON (Len Desktop): over this chat's own turns, to be read and nothing else.
// They are another chat's: nothing here is sent, retried or undone, and they don't count as begun.
import type { EtiquetasDeRespuesta } from "../agent-reply-card";
import type { EarlierPart } from "./chat-host";
import { LenTurn, UserMessage } from "./chat-turn";
import { restoreTurn } from "./use-agent-chat";

const nothing = () => {};

export function EarlierTurns({ parts, projectId, initial, labels, relativeTime }: {
  readonly parts: readonly EarlierPart[];
  readonly projectId: string;
  readonly initial: string;
  readonly labels: EtiquetasDeRespuesta;
  readonly relativeTime: (ms: number) => string;
}) {
  return parts.map((part, i) => {
    const turns = part.turns.map(restoreTurn);
    return (
      <div key={i} className="flex flex-col gap-7" data-earlier="">
        {part.gone && <p className="m-0 text-center text-[13px] fg-muted" data-earlier-gone="">{part.gone}</p>}
        {turns.map((turn, n) => (
          <div key={turn.id} className="flex flex-col gap-5">
            <UserMessage turn={turn} initial={initial} projectId={projectId} />
            <LenTurn
              turn={turn}
              next={turns[n + 1]}
              isLast={false}
              currentPage={null}
              projectId={projectId}
              when={relativeTime(turn.appliedAt ?? turn.startedAt ?? Date.now())}
              vote={undefined}
              labels={labels}
              onPublished={nothing}
              onConfirmSettled={nothing}
              onAnswerQuestion={nothing}
              onDismissQuestion={nothing}
              noPage
              speaker={{ ...part.speaker, plain: true }}
            />
          </div>
        ))}
        <div role="separator" aria-label={part.line} className="flex items-center gap-3 text-[12.5px] fg-muted" data-earlier-line="">
          <span className="h-0 flex-1 border-t bd" /><span className="text-center">{part.line}</span><span className="h-0 flex-1 border-t bd" />
        </div>
      </div>
    );
  });
}
