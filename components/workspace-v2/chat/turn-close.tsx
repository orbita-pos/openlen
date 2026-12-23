"use client";

// EL CIERRE DEL TURNO, EN UNA LÍNEA (plans/new-chat/, revisión del 03/10):
// «✨ Aplicado · 5 ediciones · Deshacer   26 s · 1,2 créditos   👍 👎».
//
// Las DECISIONES son las del chat de hoy, no se repiten aquí con otra forma:
//   · si hay Deshacer, `planDeUndo` (la misma llamada que lo ejecuta);
//   · «No cambió nada de la página» cuando el servidor dice que no cambió
//     (`noDocChange`), aunque Len diga «Listo ✅»: es un hecho, no un juicio;
//   · ámbar —nunca rojo— si se cortó DESPUÉS de cambiar algo: rojo mandaría a
//     repetirlo y aplicarlo dos veces;
//   · un Deshacer que el servidor rechaza no afirma nada: el cambio sigue.
// Lo nuevo es la línea: el tiempo y lo que costó (los manda el servidor), y el
// 👍/👎.

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, ChevronDown, Copy, RotateCcw } from "lucide-react";

import { CENTICREDITOS_POR_CREDITO } from "@/lib/credits-client";
import { duracionLegible } from "@/lib/workspace-v2/proceso-del-turno";
import type { FeedbackReason, TurnFeedback } from "@/lib/chat/feedback-reasons";
import type { WebSource } from "@/lib/agent/web/sources";
import { LogoStack, SourceRows } from "./sources";
import { avisoDelTurno } from "../panels/turno-cerrado";
import { ofreceDeshacer, planDeUndo, textoDelFallo, type FalloDeUndo } from "../panels/undo-turn";
import { isLenWatchOrigin } from "@/lib/projects/types";
import { isPublishNote } from "./publish-note";
import { editsOfTurn } from "./turn-changes";
import { FeedbackButtons, FeedbackForm } from "./turn-feedback";
import type { DesignTurn } from "./use-agent-chat";

/** Los créditos del turno en el idioma de quien lee («1,18» en español, «1.18»
 *  en inglés). `formatCredits` escribe siempre con punto, y la línea del cierre
 *  va en el idioma del usuario. */
export function creditsIn(locale: string, centicredits: number): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(centicredits / CENTICREDITOS_POR_CREDITO);
}

const NO_SOURCES: readonly WebSource[] = [];

export function TurnClose({
  turn,
  currentPage,
  vote,
  onUndo,
  onRetry,
  onRate,
  onClearRate,
  esApp = false,
  noPage = false,
  when,
  copyText = "",
  sources = NO_SOURCES,
}: {
  /** When it was («hace 2 min»): the turn has no header to say it. */
  when?: string;
  /** What «Copy» copies: Len's words. */
  copyText?: string;
  /** The pages he looked at. */
  sources?: readonly WebSource[];
  turn: DesignTurn;
  currentPage: string | null;
  vote: TurnFeedback | undefined;
  /** Sin él no hay «Deshacer»: quien sólo mira (un lector) no deshace. */
  onUndo?: (turn: DesignTurn) => void;
  /** Absent: it is another chat's, only to be read. */
  onRetry?: ((turn: DesignTurn) => void) | undefined;
  /** Devuelve si el servidor guardó el voto: «Gracias» sólo entonces. */
  onRate?: (rating: "up" | "down", reasons?: readonly FeedbackReason[], note?: string | null) => Promise<boolean>;
  onClearRate?: () => Promise<boolean>;
  /** El proyecto es una app: «No cambió nada de la app», «Revisa la app». */
  esApp?: boolean;
  /** There is no page here (an assistant's place, the person's space): nothing is said about one not changing. */
  noPage?: boolean;
}) {
  const t = useTranslations("panelsChat");
  const tAgent = useTranslations("wsPage.agent");
  const locale = useLocale();
  const [form, setForm] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [copied, setCopied] = useState(false);
  // Lo que se dice junto a los pulgares: «Gracias» cuando el servidor guardó el
  // voto, y que no se pudo cuando no (antes decía «Gracias» aunque el guardado
  // fallara, y el voto volvía atrás en silencio).
  const [said, setSaid] = useState<"thanks" | "failed" | null>(null);
  const tell = (ok: boolean) => {
    setSaid(ok ? "thanks" : "failed");
    if (ok) window.setTimeout(() => setSaid((s) => (s === "thanks" ? null : s)), 2400);
  };

  if (turn.status === "streaming") return null;

  if (turn.status === "error") {
    return (
      <div className="nc-state nc-up" data-tone="bad">
        <span className="min-w-0 flex-1 break-words">
          {turn.errorText ?? t("errors.generic")}{" "}
          {onRetry && (
            <button type="button" onClick={() => onRetry(turn)} className="nc-link whitespace-nowrap">
              {t("error.retry")}
            </button>
          )}
        </span>
      </div>
    );
  }

  const durationMs =
    turn.durationMs ??
    (turn.startedAt !== undefined && turn.appliedAt !== undefined && turn.appliedAt >= turn.startedAt
      ? turn.appliedAt - turn.startedAt
      : null);
  const stats = [
    when ?? null,
    durationMs !== null ? duracionLegible(durationMs, locale) : null,
    typeof turn.centicredits === "number"
      ? t("newChat.close.credits", { credits: creditsIn(locale, turn.centicredits) })
      : null,
  ].filter((x): x is string => x !== null);

  const up = async () => {
    if (!onRate || !onClearRate) return;
    setSaid(null);
    if (vote?.rating === "up") {
      if (!(await onClearRate())) setSaid("failed");
      return;
    }
    setForm(false);
    tell(await onRate("up"));
  };
  const down = async () => {
    if (!onRate || !onClearRate) return;
    setSaid(null);
    if (vote?.rating === "down" && !form) {
      if (!(await onClearRate())) setSaid("failed");
      return;
    }
    setForm(true);
    const ok = await onRate("down", vote?.rating === "down" ? vote.reasons : [], vote?.rating === "down" ? vote.note : null);
    if (!ok) setSaid("failed");
  };

  const plan = turn.status === "applied" && !turn.noDocChange ? planDeUndo(turn, currentPage) : null;
  // Len Watch fixed it in a worktree (spec local 2026-10-30-len-watch, §5.5): nothing of the draft to undo here.
  const enUnWorktree = turn.origen !== undefined && isLenWatchOrigin(turn.origen) && turn.origen.worktree === true;
  const edits = editsOfTurn(turn);
  // CORTADO a medias (tras cambiar algo): «se cortó antes de terminar…». Un
  // aviso SIN corte —el tope o la conversación que no cabe— no se cortó: se
  // dice tal cual, sin la plantilla (el turno sí terminó su cierre).
  // A5: al recargar, el motivo sale de la fila (`avisoDelTurno`).
  const aviso = avisoDelTurno(turn, (code) => tAgent(`errors.${code}`));
  const notice = aviso?.cortado ? t(esApp ? "cutShortApp" : "cutShort", { reason: aviso.motivo }) : aviso?.motivo ?? null;
  // La nota «✓ Publicada…» no es un turno de Len: sin la etiqueta de «No cambió
  // nada» (ver `publish-note.ts`).
  // Nor with no page here (an assistant's place, the space): «nothing changed on the page» would be every answer's.
  const showLabel = !(turn.status !== "reverted" && turn.noDocChange && (noPage || (turn.status === "applied" && isPublishNote(turn))));

  return (
    <div className="space-y-1.5">
      <div className="nc-up -ml-1.5 flex flex-wrap items-center gap-x-1 gap-y-1 text-[12.5px] fg-faint">
        {sources.length > 0 && (
          <button
            type="button"
            aria-expanded={showSources}
            onClick={() => setShowSources((x) => !x)}
            className="nc-btn nc-btn-sm ml-1.5 mr-1 !pl-2"
            data-turn-sources=""
          >
            <LogoStack sources={sources} max={3} size={16} />
            {t("newChat.sources.count", { count: sources.length })}
            <ChevronDown size={13} className={`transition-transform motion-reduce:transition-none ${showSources ? "rotate-180" : ""}`} />
          </button>
        )}
        {copyText.trim() !== "" && (
          <button
            type="button"
            aria-label={t(copied ? "sideQuestion.copied" : "sideQuestion.copy")}
            title={t(copied ? "sideQuestion.copied" : "sideQuestion.copy")}
            onClick={() => {
              void navigator.clipboard?.writeText(copyText).then(
                () => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1600);
                },
                () => {},
              );
            }}
            className="nc-icon-btn"
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
        )}
        {turn.status === "applied" && !turn.noDocChange && onUndo && !enUnWorktree && ofreceDeshacer(plan) && (
          <button
            type="button"
            onClick={() => onUndo(turn)}
            disabled={turn.undoEnCurso === true}
            className="nc-btn nc-btn-sm !bg-transparent !px-2 fg-muted hover:!bg-[var(--nc-soft)]"
          >
            <RotateCcw size={14} />
            {turn.undoEnCurso ? t("applied.undoing") : t("applied.undo")}
          </button>
        )}
        {showLabel && (
          <span className="px-1.5">
            {turn.status === "reverted"
              ? t("reverted")
              : turn.noDocChange
                ? t(esApp ? "noChange.labelApp" : "noChange.label")
                : edits > 0
                  ? t("newChat.close.appliedEdits", { count: edits })
                  : t("newChat.close.applied")}
          </span>
        )}
        {/* What only shows on hover goes last: hidden, it leaves no hole in the line. */}
        {onRate && <FeedbackButtons vote={vote} onUp={up} onDown={down} />}
        {stats.length > 0 && <span className="nc-fb px-1.5 tabular-nums">{stats.join(" · ")}</span>}
        {typeof turn.compactedTokens === "number" && (
          // A11 · como el «Compacted» de Claude Code: aquí se resumió la
          // conversación. Es para quien lee el chat; el modelo nunca lo ve.
          <span className="px-1.5 tabular-nums" data-compacted="">
            {t("newChat.close.compacted", { tokens: new Intl.NumberFormat(locale).format(turn.compactedTokens) })}
          </span>
        )}
        {said === "thanks" && <span className="px-1.5">{t("newChat.feedback.thanks")}</span>}
        {said === "failed" && <span className="px-1.5 nc-bad">{t("newChat.feedback.failed")}</span>}
      </div>
      {showSources && <SourceRows sources={sources} />}
      {plan?.kind === "imposible" && plan.motivo === "otra-pagina" && (
        <p className="text-[12.5px] leading-snug fg-faint">{t("applied.otherPage")}</p>
      )}
      {notice && (
        <div className="nc-state pt-1">
          <span className="min-w-0 flex-1 break-words">{notice}</span>
        </div>
      )}
      {turn.undoFallo && <UndoFailedNotice failure={turn.undoFallo} />}
      {turn.status === "reverted" && turn.noSeDeshizo && turn.noSeDeshizo.length > 0 && (
        // F2: deshecho, pero lo que cambió el turno en la base de datos, la
        // memoria o los ajustes no vuelve con él. Se dice.
        <p className="text-[12.5px] leading-snug fg-faint">{t("undo.notUndone", { rutas: turn.noSeDeshizo.join(", ") })}</p>
      )}
      {form && onRate && (
        <FeedbackForm
          initial={vote}
          onSend={async (reasons, note) => {
            const ok = await onRate("down", reasons, note);
            // Si falla, el formulario se queda abierto con lo escrito.
            if (ok) setForm(false);
            tell(ok);
          }}
          onCancel={() => setForm(false)}
        />
      )}
    </div>
  );
}

/** El Deshacer que el servidor rechazó: el cambio SIGUE aplicado. Sale debajo
 *  del cierre —en el último turno, casi siempre por debajo del borde de la
 *  lista—, así que se trae a la vista, como el formulario del 👎: si no, el
 *  botón parecía no hacer nada. Y se anuncia: es la respuesta a lo que se acaba
 *  de pulsar. Cada fallo es un objeto nuevo, así que un segundo intento fallido
 *  vuelve a traerlo. */
function UndoFailedNotice({ failure }: { failure: FalloDeUndo }) {
  const t = useTranslations("panelsChat");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [failure]);
  return (
    <div ref={box} role="alert" className="nc-state pt-1" data-tone="bad">
      <span className="min-w-0 flex-1 break-words">
        {t(textoDelFallo(failure).clave, textoDelFallo(failure).valores)}
      </span>
    </div>
  );
}
