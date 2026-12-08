"use client";
// ONE CARD OF WHAT VISITORS ASKED FOR (spec local 2026-11-06-asistente-propio, §4.3.3, §4.6): «De Lucía · Envíos a
// domicilio · 5 clientes lo pidieron · Que Len lo haga · Ahora no». Shared by Len's chat (../chat/assistant-request-cards.tsx)
// and her «Pedidos» (./visitor-requests.tsx). Its title was written from visitors' words: React escapes it, and it is
// never HTML. Without `onPress` (a reader) it has no buttons.
import "../chat/new-chat.css";
import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";

import type { RequestCardView } from "@/lib/assistants/requests/view";

export type RequestCardData = RequestCardView;

/** The card's failure, as the owner reads it. */
function failureText(failure: string, t: ReturnType<typeof useTranslations>): string {
  return failure === "no_credits" ? t("ownAssistant.requests.noCredits") : t("ownAssistant.requests.failed");
}

export function RequestCard({
  card,
  assistantName,
  onPress,
  busy,
  failed,
  highlight,
  children,
}: {
  card: RequestCardData;
  assistantName: string;
  /** Absent: read-only, no buttons. */
  onPress?: (action: "accept" | "dismiss") => void;
  busy: boolean;
  /** The last press of this card failed here. */
  failed: boolean;
  highlight: boolean;
  /** What goes under it (her «Pedidos»: where Len is working). */
  children?: React.ReactNode;
}) {
  const t = useTranslations("panelsChat");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [highlight]);
  const waiting = card.status === "pending";
  const alert = failed ? t("ownAssistant.requests.failed") : waiting && card.failure ? failureText(card.failure, t) : null;
  return (
    // `nc` of its own: her «Pedidos» mounts this card outside the chat. Decided, it is a quiet line with no box.
    <div className="nc">
    <div
      ref={ref}
      data-assistant-request-card={card.id}
      data-highlight={highlight}
      className={`text-[14px] ${waiting ? "nc-need" : "rounded-[10px] py-1"} ${highlight ? "outline outline-2 outline-offset-2 outline-[color:var(--fg)]" : ""}`}
    >
      <div className="flex items-center gap-2 text-[13px] fg-faint">
        <span className="min-w-0 truncate">
          {t("ownAssistant.requests.from", { name: assistantName })}
          {!waiting && (
            <>
              {" · "}
              <b className="font-normal fg-muted">{card.title}</b> · {t("ownAssistant.requests.visitors", { count: card.visitors })}
            </>
          )}
        </span>
        {!waiting && (
          <span data-request-state={card.status} className="ml-auto shrink-0 fg-muted">
            {card.status === "accepted" ? t("ownAssistant.requests.done") : t("ownAssistant.requests.dismissed")}
          </span>
        )}
      </div>
      {waiting && (
        <>
          <b className="nc-need-title block">{card.title}</b>
          <p className="nc-need-sub">{t("ownAssistant.requests.visitors", { count: card.visitors })}</p>
        </>
      )}
      {alert && (
        <p role="alert" className="nc-state mt-2" data-tone="bad">
          {alert}
        </p>
      )}
      {onPress && waiting && (
        <div className="nc-need-actions">
          <button
            type="button"
            data-request-do-it=""
            disabled={busy}
            onClick={() => onPress("accept")}
            className="nc-btn nc-btn-primary order-last"
          >
            {t("ownAssistant.requests.doIt")}
          </button>
          <button
            type="button"
            data-request-not-now=""
            disabled={busy}
            onClick={() => onPress("dismiss")}
            className="nc-btn"
          >
            {t("ownAssistant.requests.notNow")}
          </button>
        </div>
      )}
      {children}
    </div>
    </div>
  );
}
