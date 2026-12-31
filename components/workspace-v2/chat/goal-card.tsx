"use client";

// LA TARJETA DEL ENCARGO (pieza 8 de Len 2.5), encima del compositor: lo que
// enseña el `/goal` de DeepSeek al consultarlo —el objetivo, la ronda, si sigue
// solo, está en pausa o se atascó y por qué— con sus dos controles del dueño:
// «Reanudar» (un turno: la ronda siguiente) y «Quitar» (`/goal clear`). Oculta
// sin encargo o completo: el cierre de Len ya contó lo hecho.

import { useTranslations } from "next-intl";
import { Flag, Play, X } from "lucide-react";

import { goalCard, type GoalView } from "./goal-state";

export function GoalCardView({
  goal,
  busy,
  stoppedFor,
  onResume,
  onClear,
}: {
  goal: GoalView | null;
  /** Un turno trabajando (de este encargo u otro): los controles esperan. */
  busy: boolean;
  /** La cadena paró porque no quedaba saldo (`done.round.stopped`). */
  stoppedFor: "credits" | "free" | null;
  onResume: () => void;
  onClear: () => void;
}) {
  const t = useTranslations("panelsChat");
  const card = goalCard(goal);
  if (card.kind === "hidden") return null;

  const estado = t(`newChat.goal.${card.kind}`);
  const motivo = card.roundLimit
    ? t("newChat.goal.roundLimit", { max: card.maxGoalRounds })
    : card.kind === "blocked"
      ? card.reason
      : stoppedFor && card.kind === "paused"
        ? t(stoppedFor === "free" ? "newChat.goal.freeSpent" : "newChat.goal.noCredits")
        : null;
  const tono = card.kind === "blocked" ? "nc-warn" : "";

  return (
    // One quiet line; the objective truncates (whole in its title) and the rest wraps under it when it doesn't fit.
    <div className="nc-up mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-2 text-[13px] leading-normal fg-muted">
      <Flag size={15} className="shrink-0" />
      <span className="min-w-[8rem] flex-1 truncate" title={card.objective}>
        {t("newChat.goal.label")}: <b className="font-medium fg">{card.objective}</b>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        <span className="tabular-nums">{t("newChat.goal.round", { round: card.round, max: card.maxGoalRounds })}</span>
        <span className={tono}>· {estado}</span>
        {card.kind !== "running" && (
          <span className="flex items-center">
            {card.canResume && (
              <button type="button" onClick={onResume} disabled={busy} title={t("newChat.goal.resume")} className="nc-icon-btn disabled:opacity-40 max-md:!h-[34px] max-md:!w-[34px]">
                <Play size={15} aria-hidden />
                <span className="sr-only">{t("newChat.goal.resume")}</span>
              </button>
            )}
            <button type="button" onClick={onClear} disabled={busy} title={t("newChat.goal.clear")} className="nc-icon-btn disabled:opacity-40 max-md:!h-[34px] max-md:!w-[34px]">
              <X size={15} aria-hidden />
              <span className="sr-only">{t("newChat.goal.clear")}</span>
            </button>
          </span>
        )}
      </span>
      {motivo && (
        <span className="line-clamp-2 w-full break-words pl-[25px]" title={motivo}>
          {motivo}
        </span>
      )}
    </div>
  );
}
