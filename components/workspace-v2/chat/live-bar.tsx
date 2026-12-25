"use client";

// LA BARRA VIVA (plans/new-chat/, del mock): la cara de Len, qué está haciendo y
// desde cuándo, encima del compositor. «Buscando fotos · trabajando · 12 s»,
// «Esperando tu respuesta · Te toca», «Listo · pídele otra cosa». El ■ vive
// aquí y en el botón del compositor: los dos piden parar al servidor.
//
// Lo que dice sale de `liveStatus` (puro, con prueba).

import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Bot, Square } from "lucide-react";

import { CaraDeLen } from "@/components/llamada/cara-de-len";
import { isRunning, retryPhase, type Activity, type LiveStatus } from "./live-status";

export function LiveBar({
  status,
  onStop,
  esApp = false,
  subagentsRunning = 0,
  speaker,
}: {
  /** The person's own assistant's place (spec local 2026-11-06-asistente-propio): its figure instead of Len's face, and
   *  its name where the bar names Len. Absent = Len. */
  speaker?: { readonly name: string; readonly face: ReactNode };
  status: LiveStatus;
  onStop: () => void;
  /** El proyecto es una app: lo que nombra la página («Leyendo tu página») nombra la app. */
  esApp?: boolean;
  /** Len's subagents still working (spec local 2026-11-01-subagentes-de-len): they go on after his turn. */
  subagentsRunning?: number;
}) {
  const t = useTranslations("panelsChat");
  // In an app every file is its code: its own words win over «un fichero».
  const activityLabel = (a: Activity) =>
    esApp && (a === "reading" || a === "readingFile")
      ? t("newChat.activity.readingApp")
      : esApp && (a === "editing" || a === "editingFile")
        ? t("newChat.activity.editingApp")
        : t(`newChat.activity.${a}`);
  const locale = useLocale();
  // «1,7k caracteres» en español, «1.7k chars» en inglés: el número en el
  // idioma de quien lee (el chat de hoy lo escribía siempre con punto).
  const charsLabel = (n: number) =>
    n < 1000
      ? t("chars.count", { count: n })
      : t("chars.thousands", { count: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n / 1000) });
  // `isRunning`: también un reintento (el ■ no puede irse justo mientras espera).
  const running = isRunning(status);
  const startedAt = status.kind === "thinking" || status.kind === "working" ? status.startedAt : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  // LO QUE SE ANUNCIA va en su propia región, siempre montada (una región que
  // nace ya con texto no la lee ningún lector de pantalla) y sin el contador:
  // con la barra entera como región viva, «12 s», «13 s»… se leía cada segundo
  // mientras durara el turno, y el ■ quedaba dentro de un estado. Sólo lo que
  // cambia de verdad: qué hace, el turno es tuyo, terminó, falló.
  //
  // Entre paso y paso la barra dice «Escribiendo»; anunciado, eso volvía entre
  // cada herramienta («Buscando fotos», «Escribiendo», «Cambiando la página»,
  // «Escribiendo»…). Se queda dicho lo último que hizo de verdad.
  // Only what was said while he worked: a turn that ended or an answered question never stays (2026-12-25, in production).
  const [spoken, setSpoken] = useState({ text: "", atWork: false });
  const subagentsLine =
    subagentsRunning > 0 ? (
      <span className="flex basis-full items-center gap-1.5 text-[13px] fg-muted" data-subagents-working="">
        <Bot size={14} className="shrink-0" />
        {t("subagent.liveBar", { n: subagentsRunning })}
      </span>
    ) : null;
  if (status.kind === "idle") {
    if (spoken.text !== "") setSpoken({ text: "", atWork: false });
    return (
      <>
        <span className="sr-only" role="status" aria-live="polite" />
        {subagentsLine && <div className="nc-up flex items-center py-2 pl-1.5 pr-2">{subagentsLine}</div>}
      </>
    );
  }
  const seconds = startedAt !== null ? Math.max(0, Math.floor((now - startedAt) / 1000)) : null;

  let verb: string;
  let meta: string | null = null;
  let why: string | null = null;
  // El contador: se ve, pero no se anuncia.
  let ticking = false;
  switch (status.kind) {
    case "thinking":
      verb = t("newChat.live.thinking");
      meta = seconds !== null ? t("newChat.live.working", { seconds }) : null;
      ticking = meta !== null;
      break;
    case "working":
      // El camino de reserva (`ai-design`) gotea la página entera: se dice
      // cuánto lleva, como el chat de hoy (C3). Al lector de pantalla no: el
      // número cambia con cada trozo; para él sigue siendo «Escribiendo».
      verb =
        status.activity
          ? activityLabel(status.activity)
          : status.streamedChars
            ? t("streaming.writingPage", { chars: charsLabel(status.streamedChars) })
            : t("newChat.live.writing");
      meta = status.onServer
        ? t("newChat.live.onServer")
        : seconds !== null
          ? t("newChat.live.working", { seconds })
          : null;
      ticking = !status.onServer && meta !== null;
      break;
    case "waiting":
      verb = status.reason === "question" ? t("newChat.live.waitingAnswer") : t("newChat.live.waitingApproval");
      // Pieza 3: dentro del turno no está «en pausa»: Len sigue al contestar.
      meta =
        status.reason === "question" && status.live
          ? speaker
            ? t("ownAssistant.speaker.yourTurnLive", { name: speaker.name })
            : t("newChat.live.yourTurnLive")
          : t("newChat.live.yourTurn");
      // Pieza 7: la del modo plan, en el idioma del dueño.
      why =
        status.reason === "question" && status.intent === "plan-review"
          ? t("newChat.plan.reviewQuestion")
          : status.reason === "question" && status.intent === "plan-consent"
            ? t("newChat.plan.consentQuestion")
            : status.reason === "question" && status.intent === "secrets"
              ? t("functionSecrets.liveWaiting")
              : status.reason === "question" && status.intent === "email-domain"
                ? t("emailDomain.liveWaiting")
                : status.question || null;
      break;
    case "done":
      verb = t("newChat.live.done");
      meta = t("newChat.live.doneHint");
      break;
    case "stopped":
      verb = t("newChat.live.stopped");
      meta = t("newChat.live.stoppedHint");
      break;
    case "failed":
      verb = t("newChat.live.failed");
      why = status.message;
      break;
    case "retrying": {
      // Esperando: «Reintentando · en 3 s · intento 2 de 5» (como Claude Code).
      // Vencida la espera, el intento nuevo ya está pensando aunque no haya
      // llegado texto: «Pensando · intento 2 de 5».
      const phase = retryPhase(status, now);
      if (phase.waiting) {
        verb = t("newChat.live.retrying");
        meta = t("newChat.live.retryingHint", { seconds: phase.seconds, attempt: status.attempt, max: status.maxAttempts });
        ticking = true;
      } else {
        verb = t("newChat.live.thinking");
        meta = t("newChat.live.retryingAttempt", { attempt: status.attempt, max: status.maxAttempts });
      }
      break;
    }
    case "compacting":
      verb = t("newChat.live.compacting");
      meta = t("newChat.live.compactingHint");
      break;
  }

  // The step he is on shines in the turn itself: here, only his face and for how long. «Done» needs no words: the answer
  // is there (screen readers still hear it).
  const inTurn = status.kind === "working" && Boolean(status.activity);

  const atWork = status.kind === "working" || status.kind === "thinking";
  const between = status.kind === "working" && !status.activity && spoken.atWork;
  const spokenVerb = status.kind === "working" && !status.activity ? t("newChat.live.writing") : verb;
  const announced = between ? spoken.text : [spokenVerb, ticking ? null : meta, why].filter(Boolean).join(". ");
  if (announced !== spoken.text || atWork !== spoken.atWork) setSpoken({ text: announced, atWork });

  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">
        {announced}
      </span>
      {(status.kind !== "done" || subagentsLine) && <div className="nc-up flex min-h-[44px] items-center gap-2.5 py-1.5 pl-1.5 pr-1">
        {speaker ? (
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center" data-live-speaker="">
            {speaker.face}
          </span>
        ) : (
          <span className="flex shrink-0" data-len-face="">
            <CaraDeLen estado={status.face} props="compact" className="h-[30px] w-[30px] shrink-0" />
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 leading-[1.4]">
          {/* Lo que ya dice la región de arriba, oculto para no leerlo dos
              veces; el contador no está allí, así que se deja leer. */}
          {!inTurn && <span aria-hidden className={`text-[14px] fg-muted ${running ? "nc-shimmer" : ""}`}>{verb}</span>}
          {meta && (
            <span aria-hidden={!ticking} className="text-[13px] tabular-nums fg-faint first-letter:uppercase inline-block">
              {meta}
            </span>
          )}
          {why && <span aria-hidden className="line-clamp-1 basis-full text-[13px] fg-faint">{why}</span>}
          {subagentsLine}
        </div>
        {running && (
          <button
            type="button"
            onClick={onStop}
            aria-label={t("composer.stop")}
            title={t("composer.stop")}
            className="nc-icon-btn shrink-0"
          >
            <Square size={11} className="fill-current" />
          </button>
        )}
      </div>}
    </>
  );
}
