"use client";

// UN TURNO EN EL CHAT NUEVO (plans/new-chat/): tu mensaje y lo que hizo Len.
//
// Tu mensaje: el texto, la imagen y el elemento acotado que viajaron con él (la
// prueba de que se mandaron), y lo que escribiste a media faena (`↳`) como
// burbujas aparte. Lo de Len, de arriba abajo: los pasos (plegados al cerrar),
// lo que dijo, la pregunta si acabó preguntando, lo que cambió, las tarjetas de
// publicar y de responder, y el cierre. Todo con las piezas y reglas de siempre.

import { DeliveredFiles } from "./delivered-files";
import { PlacesMapCards } from "./places-map-card";
import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AlarmClock, ArrowUpRight, AtSign, Bell, Bot, Box, ChevronDown, ChevronUp, Crosshair, CornerDownRight, FileText, Film, Flag, MessageCircleHeart, MessageSquareText, Send, ShieldAlert, Wrench } from "lucide-react";
import { isAssistantRequestOrigin, isChatPeerOrigin, isEventTaskOrigin, isLenMessageOrigin, isLenWatchOrigin, isScheduledOrigin, isSubagentOrigin, isTelegramOrigin, isToolCreationOrigin, type TurnOrigin } from "@/lib/projects/types";
import { isLocalFile, isModelFile, isVideoFile } from "@/lib/projects/chat-files";

import { AvatarContent } from "../avatar-content";
import { TextoDeLen } from "../texto-de-len";
import { LenFace } from "./len-face";
import { LenReply } from "./len-reply";
import { AgentConfirmCard } from "../agent-confirm-card";
import { InstallConfirmCard } from "../tools/install-confirm-card";
import { AssistantCreateCard } from "../assistant/create-card";
import { McpApprovalCardView } from "./mcp-approval-card";
import { SkillProposalsCard } from "./skill-proposals-card";
import { useChatHost } from "./chat-host";
import { ChatProposalCards } from "./chat-proposal-card";
import { AskedCard } from "./runtime/asked-card";
import type { Decide } from "./runtime/types";
import { AgentReplyCard, type EtiquetasDeRespuesta } from "../agent-reply-card";
import { mismaPagina } from "../panels/undo-turn";
import { cambiosEnVivo, type CambiosDeUnTurno } from "@/lib/workspace-v2/cambios-en-vivo";
import { abrirEnElCodigo, abrirFicheroDelTurno, rutasDelTurno } from "@/lib/workspace-v2/abrir-fichero";
import type { FeedbackReason, TurnFeedback } from "@/lib/chat/feedback-reasons";
import { ChangesCard } from "./changes-card";
import { wroteOnlyItsOwnPage } from "./turn-changes";
import { questionOf, questionsOf } from "./live-status";
import { asksTheOwner, questionText, type QuestionAnswer, type UserQuestion } from "@/lib/agent/ask-user-question";
import { QuestionCard, withoutTrailingQuestion } from "./question-card";
import { StepsCard, visibleSteps } from "./steps-card";
import { sourcesOfActions } from "@/lib/agent/web/sources";
import { TurnSources } from "./sources";
import { TurnClose } from "./turn-close";
import type { DesignTurn } from "./use-agent-chat";
import { roundOfTurn } from "./goal-state";
import { TextoConMenciones } from "../hilos-del-codigo";
import { highlightOnCanvas } from "../mention-highlight";

const SIN_MENCIONES: readonly string[] = [];
import type { PersonaMencionable } from "@/lib/workspace-v2/menciones";
import { latestTodosOfActions } from "@/lib/agent/todo-list";
import { TodoListView, continueStep } from "./todo-list";
import { ArtifactTurnCards } from "../artifacts/artifact-turn-cards";
import { LocalHelpers, SubagentCards } from "./subagent-card";
import { workspaceSrc } from "@/lib/files/image-paths";
import { splitLeadingQuotes } from "@/lib/agent/side-question";

const NO_TURNS: readonly CambiosDeUnTurno[] = [];

/** Tu mensaje y lo que corregiste a media faena (las líneas `↳`). */
export function splitCorrections(userText: string): { text: string; corrections: string[] } {
  const parts = userText.split("\n↳ ");
  return { text: parts[0] ?? "", corrections: parts.slice(1) };
}

/** Lo que el dueño contestó a la pregunta de un turno con el SIGUIENTE, como lo
 *  ve en su burbuja (`UserMessage`). Si el siguiente es una ronda del encargo,
 *  su mensaje es el `<goal_round>` que sólo lee el modelo: la ronda 1 la
 *  escribió el dueño —su objetivo—; una posterior la abrió el conductor o
 *  «reanudar», y la pregunta quedó sin respuesta (el `ASK_CANCELLED` de
 *  DeepSeek), salvo lo que escribiera a media ronda. */
export function answerOfNextTurn(next: DesignTurn | undefined): { answer: string | null; cancelled: boolean } {
  if (!next) return { answer: null, cancelled: false };
  const { text, corrections } = splitCorrections(next.userText);
  const ronda = roundOfTurn(text);
  if (!ronda) return { answer: next.userText, cancelled: false };
  if (ronda.round === 1) return { answer: ronda.objective, cancelled: false };
  return corrections.length > 0 ? { answer: corrections.join("\n"), cancelled: false } : { answer: null, cancelled: true };
}

/** La inicial de un nombre (o de un correo, sin el dominio). */
export function inicialDe(nombre: string | null | undefined): string {
  const limpio = nombre?.trim().split("@")[0] ?? "";
  return (limpio.charAt(0) || "?").toUpperCase();
}

/** A turn whose message Len or the server wrote, not the person: another chat's, Len's to an agent, the subagents'
 *  results, Len Watch's. It wears Len's face (seen in production, 2026-12-25: a child chat's result wore the person's
 *  photo). A task's prompt and what an assistant passes on are the person's own words. */
function lenWrote(o: TurnOrigin | undefined): boolean {
  return o !== undefined && (isChatPeerOrigin(o) || isLenMessageOrigin(o) || isSubagentOrigin(o) || isLenWatchOrigin(o));
}

const SIN_GENTE: readonly PersonaMencionable[] = [];
const SIN_COLOR = () => "";

export function UserMessage({
  turn,
  initial,
  onAbrirOrigen,
  onAbrirChat,
  gente = SIN_GENTE,
  colorDe = SIN_COLOR,
  yo = null,
  projectId,
  below,
}: {
  turn: DesignTurn;
  /** Under what the person wrote. */
  below?: ReactNode;
  initial: string;
  /** Pedido desde un hilo del código: abrir ese fichero en «Código». */
  onAbrirOrigen?: (ruta: string) => void;
  /** Paso 2b: abrir el chat origen cuando un mensaje vino de otra sesión. */
  onAbrirChat?: (chatId: string, fromProjectId?: string) => void;
  /** El chat del equipo: la gente del proyecto, para pintar sus menciones en
   *  su color. Sin ella, sólo `@Len` (en naranja). */
  gente?: readonly PersonaMencionable[];
  colorDe?: (userId: string) => string;
  /** Quien mira: un turno recién mandado (sin `autorId`) es suyo, con su foto. */
  yo?: string | null;
  /** The project of this chat: a photo that is a file of its folder is painted from the folder's route. */
  projectId?: string | null;
}) {
  const t = useTranslations("panelsChat");
  const { text: escrito, corrections } = splitCorrections(turn.userText);
  // Una foto, como siempre; con dos o más (Crear es Len), todas.
  const fotos = turn.attachedImages ?? (turn.attachedImage ? [turn.attachedImage] : []);
  // PIEZA 8 · LAS RONDAS DEL ENCARGO: su mensaje (el de DeepSeek) queda en la
  // charla porque lo lee el modelo, pero el dueño no lo escribió. La ronda 1 es
  // su mensaje —su objetivo—; las siguientes, una línea.
  const ronda = roundOfTurn(escrito);
  const text = ronda ? ronda.objective : escrito;
  const { quotes: leadingQuotes, rest: mainText } = splitLeadingQuotes(text);
  // Del servidor, `autorId` es quien lo pidió (el dueño, si NULL: lib/projects/chat.ts);
  // recién mandado desde aquí no lo lleva, y es de quien mira.
  const quien = turn.autorId ?? yo;
  const byLen = lenWrote(turn.origen);
  /** Nobody wrote it: it began with what other chats said. */
  const fromChats = turn.peerMessages !== undefined && !turn.origen && escrito === "" && fotos.length === 0 && !turn.attachedFiles?.length;
  const avatar = quien ? (gente.find((p) => p.userId === quien)?.avatar ?? null) : null;
  if (ronda && ronda.round > 1) {
    return (
      <div className="flex flex-col items-end gap-1.5">
        <div className="nc-up flex w-full items-center gap-2 text-[12.5px] fg-faint">
          <span className="h-px flex-1 bg-[var(--border)]" />
          <Flag size={11} className="shrink-0" />
          <span className="shrink-0 tabular-nums">{t("newChat.goal.roundLine", { round: ronda.round, max: ronda.maxGoalRounds })}</span>
          <span className="h-px flex-1 bg-[var(--border)]" />
        </div>
        {corrections.map((c, i) => (
          <CorrectionBubble key={i} text={c} />
        ))}
        {(turn.peerMessages ?? []).map((pm, i) => (
          <PeerMessageBubble
            key={`${pm.fromChatId}-${i}`}
            message={pm}
            label={
              pm.fromProjectTitle
                ? t("turn.fromChatProject", { chat: pm.fromTitle, project: pm.fromProjectTitle })
                : t("turn.fromChat", { chat: pm.fromTitle })
            }
            onOpenChat={onAbrirChat ? () => onAbrirChat(pm.fromChatId, pm.fromProjectId) : undefined}
          />
        ))}
      </div>
    );
  }
  return (
    <div className={below ? "group/said flex flex-col items-end gap-1.5" : "flex flex-col items-end gap-1.5"}>
      {!fromChats && <div className="nc-up flex w-full items-end justify-end gap-2">
        <div data-user-bubble="" className="max-w-[86%] whitespace-pre-wrap break-words rounded-[20px] border border-transparent bg-[var(--nc-bubble)] px-4 py-2.5 text-[15px] leading-[1.5] fg">
          {fotos.length > 0 && (
            <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] fg-muted">
              {fotos.map((f) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={f.url} src={workspaceSrc(projectId, f.url)} alt="" className="h-16 w-16 rounded-[12px] object-cover" />
              ))}
              {fotos.length > 1 ? t("turn.imagesSent", { count: fotos.length }) : t("turn.imageSent")}
            </div>
          )}
          {/* Los PDF del mensaje (26/10): la prueba de que fueron con él, como las fotos. */}
          {turn.attachedFiles?.map((f) => {
            const Tag = isLocalFile(f) ? "span" : "a";
            return (
            <Tag
              key={f.url}
              {...(Tag === "a" ? { href: workspaceSrc(projectId, f.url), target: "_blank", rel: "noopener noreferrer" } : {})}
              className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted hover:fg"
            >
              {isVideoFile(f) ? (
                <Film size={13} className="shrink-0" />
              ) : isModelFile(f) ? (
                <Box size={13} className="shrink-0" />
              ) : (
                <FileText size={13} className="shrink-0" />
              )}
              <span className="min-w-0 truncate">{f.name}</span>
            </Tag>
            );
          })}
          {turn.scope && (
            <div className="mb-1.5 flex min-w-0 items-center gap-1.5 text-[12.5px] fg-muted">
              <Crosshair size={12} className="shrink-0" />
              <span className="min-w-0 truncate font-mono">{turn.scope.hint}</span>
            </div>
          )}
          {turn.origen && isScheduledOrigin(turn.origen) ? (
            // A SCHEDULED TASK'S RUN (spec local 2026-10-29-tareas-programadas, §7.5): its prompt, as
            // the person's message, with when it ran in the reader's own clock.
            <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-scheduled-turn="">
              <AlarmClock size={12} className="shrink-0" />
              <span className="min-w-0 truncate">
                {t("turn.scheduled", {
                  title: turn.origen.title,
                  // In the interface's language (the layout's `<html lang>`), in the reader's own clock.
                  when: new Intl.DateTimeFormat(document.documentElement.lang || undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(turn.origen.occurrenceAt)),
                })}
              </span>
            </div>
          ) : turn.origen && isLenWatchOrigin(turn.origen) ? (
            // A LEN WATCH TURN (spec local 2026-10-30-len-watch, §5.4): the published site stopped loading.
            <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-len-watch-turn="">
              <ShieldAlert size={12} className="shrink-0" />
              <span className="min-w-0 truncate">{t("turn.lenWatch")}</span>
            </div>
          ) : turn.origen && isSubagentOrigin(turn.origen) ? (
            // THE SUBAGENTS' RESULTS (spec local 2026-11-01-subagentes-de-len, §4.6): Len was idle when they
            // ended, so their notices started this turn; nobody wrote anything.
            <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-subagents-turn="">
              <Bot size={12} className="shrink-0" />
              <span className="min-w-0 truncate">{t("turn.fromSubagents")}</span>
            </div>
          ) : turn.origen && isEventTaskOrigin(turn.origen) ? (
            // «HAZLO» ON AN EVENT TASK'S CARD (spec local 2026-11-03-len-que-avisa, §7.7): the owner approved its
            // proposed action; nobody typed this turn's message.
            <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-event-task-turn="">
              <Bell size={12} className="shrink-0" />
              <span className="min-w-0 truncate">{t("eventTasks.cardFrom", { task: turn.origen.title })}</span>
            </div>
          ) : turn.origen && isToolCreationOrigin(turn.origen) ? (
            // «CREAR» ON A TOOL CARD (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): the host turn in the
            // person's tool project that launched the Creator; nobody typed it.
            <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-tool-creation-turn="">
              <Wrench size={12} className="shrink-0" />
              <span className="min-w-0 truncate">{t("turn.toolCreation")}</span>
            </div>
          ) : turn.origen && isAssistantRequestOrigin(turn.origen) ? (
            // «LUCÍA, DILE A LEN…» (spec local 2026-11-06-asistente-propio, §4.2): the owner's words, passed on by their
            // own assistant with `ask_len`.
            <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-assistant-request-turn="">
              <MessageCircleHeart size={12} className="shrink-0" />
              <span className="min-w-0 truncate">{t("turn.fromAssistant", { name: turn.origen.assistantName })}</span>
            </div>
          ) : turn.origen && isTelegramOrigin(turn.origen) ? (
            <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-telegram-turn="">
              <Send size={12} className="shrink-0" />
              <span className="min-w-0 truncate">{t("turn.fromTelegram")}</span>
            </div>
          ) : turn.origen && isLenMessageOrigin(turn.origen) ? (
            // LEN'S MESSAGE TO AN AGENT (spec local 2026-11-21-len-y-el-agente-conversan): the agent's turn it woke, in the
            // agent's own conversation. The row's text is Len's message; the label says from where («De Len · <page>»).
            // An agent's message to Len is the `assistant` origin above (`message: true`), «De <agent>» as ever.
            <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-len-message-turn="">
              <MessageSquareText size={12} className="shrink-0" />
              <span className="min-w-0 truncate">{t("turn.fromLen", { project: turn.origen.projectTitle })}</span>
            </div>
          ) : turn.origen && isChatPeerOrigin(turn.origen) ? (
            // PASO 2B (spec local 2026-12-09-paso-2b-chats-entre-sesiones): a message from another chat session,
            // clickable to jump directly to the sender chat (same project in place, or cross-project via URL).
            onAbrirChat ? (
              <button
                type="button"
                onClick={() => onAbrirChat(turn.origen && isChatPeerOrigin(turn.origen) ? turn.origen.fromChatId : "", turn.origen && isChatPeerOrigin(turn.origen) ? turn.origen.fromProjectId : undefined)}
                className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-left text-[12.5px] fg-muted hover:fg"
                data-chat-peer-turn=""
              >
                <MessageSquareText size={12} className="shrink-0" />
                <span className="min-w-0 truncate">
                  {turn.origen.fromProjectTitle
                    ? t("turn.fromChatProject", { chat: turn.origen.fromTitle, project: turn.origen.fromProjectTitle })
                    : t("turn.fromChat", { chat: turn.origen.fromTitle })}
                </span>
                <ArrowUpRight size={11} className="shrink-0 opacity-70" />
              </button>
            ) : (
              <div className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-[12.5px] fg-muted" data-chat-peer-turn="">
                <MessageSquareText size={12} className="shrink-0" />
                <span className="min-w-0 truncate">
                  {turn.origen.fromProjectTitle
                    ? t("turn.fromChatProject", { chat: turn.origen.fromTitle, project: turn.origen.fromProjectTitle })
                    : t("turn.fromChat", { chat: turn.origen.fromTitle })}
                </span>
              </div>
            )
          ) : turn.origen && "ruta" in turn.origen && typeof turn.origen.ruta === "string" ? (
            <button
              type="button"
              onClick={() => onAbrirOrigen?.((turn.origen as { ruta: string }).ruta)}
              className="mb-1.5 flex min-w-0 max-w-full items-center gap-1.5 text-left text-[12.5px] fg-muted hover:fg"
              data-origen-del-turno=""
            >
              <AtSign size={12} className="shrink-0" />
              <span className="min-w-0 truncate">
                {t("turn.desdeElHilo", { donde: `${turn.origen.ruta.replace(/^\/+/, "")}:${turn.origen.linea}` })}
              </span>
            </button>
          ) : null}
          {ronda && (
            <div className="mb-1 flex items-center gap-1.5 text-[12.5px] font-medium">
              <Flag size={12} className="shrink-0" />
              {t("newChat.goal.label")}
            </div>
          )}
          {/* THE «@» MENTIONS it carried (spec local 2026-10-27): painted, and
              hovering one outlines its element on the canvas. */}
          {leadingQuotes.map((q, qi) => (
            <blockquote
              key={qi}
              data-user-quote=""
              className="mb-1.5 border-l-2 bd-strong pl-2.5 text-[12.5px] leading-snug fg-muted whitespace-pre-wrap break-words"
            >
              {q}
            </blockquote>
          ))}
          {turn.origen && isChatPeerOrigin(turn.origen) ? (
            // Another chat's words are Len's: painted as his answers are.
            <div className="whitespace-normal">
              <TextoDeLen texto={mainText} rutas={SIN_MENCIONES} />
            </div>
          ) : (mainText.length > 0 || leadingQuotes.length === 0) && (
            <span
              onMouseOver={(e) => {
                const el = (e.target as HTMLElement).closest('[data-mencion="elemento"]');
                const m = el ? turn.mentions?.find((x) => x.label === el.textContent) : undefined;
                if (m?.type === "element") highlightOnCanvas(m.label, m.target);
              }}
              onMouseOut={(e) => {
                const el = (e.target as HTMLElement).closest('[data-mencion="elemento"]');
                const m = el ? turn.mentions?.find((x) => x.label === el.textContent) : undefined;
                if (m?.type === "element") highlightOnCanvas(m.label, null);
              }}
            >
              <TextoConMenciones texto={mainText} gente={gente} colorDe={colorDe} etiquetas={turn.mentions?.map((m) => m.label) ?? SIN_MENCIONES} />
            </span>
          )}
        </div>
        {/* In a shared project, whose message it is; alone with Len it goes without saying. */}
        {byLen ? (
          <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center" data-len-wrote="">
            <LenFace size={24} />
          </span>
        ) : (turn.autor || gente.length > 1) && (
          <span
            aria-hidden
            title={turn.autor}
            className="grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--nc-soft-2)] text-[10.5px] font-semibold fg"
            data-autor-del-turno={turn.autor ?? ""}
          >
            <AvatarContent avatar={avatar} initial={turn.autor ? inicialDe(turn.autor) : initial} />
          </span>
        )}
      </div>}
      {corrections.map((c, i) => (
        <CorrectionBubble key={i} text={c} />
      ))}
      {below}
      {(turn.peerMessages ?? []).map((pm, i) => (
        <PeerMessageBubble
          key={`${pm.fromChatId}-${i}`}
          message={pm}
          whole={fromChats && pm.kind === "brief"}
          label={
            pm.kind === "app" ? pm.fromTitle : pm.fromProjectTitle
              ? t("turn.fromChatProject", { chat: pm.fromTitle, project: pm.fromProjectTitle })
              : t("turn.fromChat", { chat: pm.fromTitle })
          }
          onOpenChat={onAbrirChat && pm.kind !== "app" ? () => onAbrirChat(pm.fromChatId, pm.fromProjectId) : undefined}
        />
      ))}
    </div>
  );
}

function firstLinePreview(text: string): string {
  const first = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!first) return text.trim();
  return first.length > 140 ? `${first.slice(0, 139).trimEnd()}…` : first;
}

function PeerMessageBubble({
  message,
  label,
  onOpenChat,
  whole = false,
}: {
  /** Open from the start: it is what this chat is for. */
  whole?: boolean;
  message: { readonly fromChatId: string; readonly fromTitle: string; readonly fromProjectTitle?: string; readonly summary?: string; readonly text: string };
  label: string;
  onOpenChat?: () => void;
}) {
  const [expanded, setExpanded] = useState(whole);
  const preview = message.summary?.trim() || firstLinePreview(message.text);
  const hasMore = message.text.trim() !== preview;
  return (
    <div
      data-peer-message-bubble=""
      className="nc-up flex max-w-[86%] flex-col gap-1 rounded-[18px] border bd bg-[var(--nc-soft)]/70 px-3.5 py-2 text-[13px] fg"
    >
      <div className="flex items-center justify-between gap-2 text-[11.5px] fg-muted">
        {onOpenChat ? (
          <button
            type="button"
            onClick={onOpenChat}
            className="flex min-w-0 items-center gap-1.5 text-left hover:fg"
          >
            <MessageSquareText size={11.5} className="shrink-0" />
            <span className="min-w-0 truncate">{label}</span>
            <ArrowUpRight size={10.5} className="shrink-0 opacity-70" />
          </button>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            <MessageSquareText size={11.5} className="shrink-0" />
            <span className="min-w-0 truncate">{label}</span>
          </div>
        )}
        {hasMore && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="grid h-5 w-5 shrink-0 place-items-center rounded fg-muted hover:fg"
          >
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}
      </div>
      <div className="break-words leading-snug">
        <TextoDeLen texto={expanded ? message.text : preview} rutas={SIN_MENCIONES} />
      </div>
    </div>
  );
}

function CorrectionBubble({ text }: { text: string }) {
  const { quotes, rest } = splitLeadingQuotes(text);
  return (
    <div className="nc-up flex max-w-[86%] items-start gap-2 rounded-[20px] bg-[var(--nc-soft)] px-4 py-2 text-[14px] fg">
      <CornerDownRight size={13} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        {quotes.map((q, qi) => (
          <blockquote
            key={qi}
            data-user-quote=""
            className="mb-1 border-l-2 bd-strong pl-2 text-[11.5px] leading-snug fg-muted whitespace-pre-wrap break-words"
          >
            {q}
          </blockquote>
        ))}
        {(rest.length > 0 || quotes.length === 0) && (
          <span className="whitespace-pre-wrap break-words">{rest}</span>
        )}
      </div>
    </div>
  );
}

export function LenTurn({
  turn,
  next,
  isLast,
  currentPage,
  projectId,
  when,
  vote,
  labels,
  onUndo,
  onRetry,
  onPublished,
  onInstalled,
  onConfirmSettled,
  onAnswerQuestion,
  onDismissQuestion,
  onRate,
  onClearRate,
  esApp = false,
  noPage = false,
  goalRunsOn = false,
  onContinue,
  onVisualState,
  onDecide,
  onOpenChat,
  speaker,
}: {
  /** Opens another chat of the project. */
  onOpenChat?: (chatId: string) => void;
  /** Who answers when it isn't Len: the person's own assistant, its name and its figure (spec local
   *  2026-11-06-asistente-propio). Absent = Len. `plain`: only the name changes, the answer is laid out as Len's. */
  speaker?: { readonly name: string; readonly face: ReactNode; readonly plain?: boolean };
  turn: DesignTurn;
  /** El turno siguiente, si lo hay: su mensaje es la respuesta a una pregunta. */
  next: DesignTurn | undefined;
  isLast: boolean;
  currentPage: string | null;
  projectId: string;
  when: string;
  vote: TurnFeedback | undefined;
  labels: EtiquetasDeRespuesta;
  /** Sin él no hay «Deshacer» (un lector del proyecto compartido). */
  onUndo?: (turn: DesignTurn) => void;
  onRetry?: (turn: DesignTurn) => void;
  onPublished: (url: string) => void;
  /** A tool installed from its «Instalar» card (spec local 2026-11-04-herramientas-hechas-por-len, §4.2). */
  onInstalled?: (title: string) => void;
  onConfirmSettled: (turnId: string) => void;
  /** Pieza 3: la respuesta a una pregunta de Len, desde su tarjeta. */
  onAnswerQuestion: (turnId: string, questions: readonly UserQuestion[], answers: QuestionAnswer[]) => void;
  /** Lote 7-8: «Pedir cambios» en la revisión del plan (descartar y escribir). */
  onDismissQuestion: (turnId: string) => void;
  /** Devuelve si el servidor guardó el voto: «Gracias» sólo entonces. */
  onRate?: (rating: "up" | "down", reasons?: readonly FeedbackReason[], note?: string | null) => Promise<boolean>;
  onClearRate?: () => Promise<boolean>;
  /** El proyecto es una app (ver `ChangesCard`). */
  esApp?: boolean;
  /** No page here (an assistant's place, the person's space): see `TurnClose`. */
  noPage?: boolean;
  /** Hay un encargo armado y activo: Len sigue solo, sin botón de seguir. */
  goalRunsOn?: boolean;
  /** «Sí, sigue con…» de la lista de progreso: manda ese mensaje. Sin él, no hay botón. */
  onContinue?: (text: string) => void;
  /** What an inline visual shared about itself (updateModelContext): its latest state, by widget_id (spec local
   *  2026-11-22-visuales-de-verdad). */
  onVisualState?: (widgetId: string, state: string) => void;
  /** The answer to a local agent's permission (Len Desktop). */
  onDecide?: Decide;
}) {
  const t = useTranslations("panelsChat");
  const host = useChatHost();
  const ToolCards = host?.kind === "web" ? host.parts.ToolCards : null;
  // LAS RUTAS DE ESTE TURNO ABREN SU FICHERO (la #9): las de sus pasos y las que
  // Len nombra entre comillas de código, si el turno las leyó o las cambió.
  const turnsWithChanges = useSyncExternalStore(
    cambiosEnVivo.subscribe,
    () => cambiosEnVivo.turnos(projectId),
    () => NO_TURNS,
  );
  const paths = useMemo(
    () =>
      rutasDelTurno(
        turn.actions,
        turnsWithChanges.find((x) => x.turnId === turn.id)?.ficheros.map((f) => f.ruta) ?? [],
      ),
    [turn.actions, turn.id, turnsWithChanges],
  );
  const openFile = useCallback(
    (path: string) => abrirFicheroDelTurno(projectId, turn.id, path, { cambios: cambiosEnVivo, codigo: abrirEnElCodigo }),
    [projectId, turn.id],
  );
  const sources = useMemo(() => sourcesOfActions(turn.actions), [turn.actions]);
  const question = questionOf(turn);
  // Alinear con DeepSeek: las preguntas que el dueño DESCARTÓ, asentadas y
  // «canceladas», con el plan a la vista (allí la fila queda en el hilo).
  const cancelledQuestions = (turn.actions ?? []).filter((a) => asksTheOwner(a.tool) && a.dismissed && a.preguntas?.length);
  // PIEZA 3: la pregunta que el turno ESPERA ahora mismo (se contesta y Len
  // sigue), o la que dejó al cerrar (se contesta y abre el turno siguiente;
  // sólo en el último turno, y sólo si nadie la contestó ya).
  const liveQuestions = turn.status === "streaming" && turn.pendingQuestions?.length ? turn.pendingQuestions : null;
  const endedQuestions: readonly UserQuestion[] | null = question === null ? null : (questionsOf(turn) ?? (question ? [{ id: "q1", question }] : null));
  const nextAnswer = answerOfNextTurn(next);
  const text = withoutTrailingQuestion(turn.assistantReasoning, question);
  const streaming = turn.status === "streaming";
  const samePage = mismaPagina(turn.page, currentPage);
  const hasSteps = visibleSteps(turn.actions).length > 0;
  const showChanges = turn.status === "applied" || turn.status === "reverted";
  // LA LISTA DE PROGRESO (spec local 2026-10-15): la última del turno.
  const todos = latestTodosOfActions(turn.actions);
  const offer = continueStep({ todos, isLast, status: turn.status, cortado: turn.cortado, goalRunsOn, endedOnQuestion: question !== null });

  // Nada que enseñar todavía: la barra viva dice «Pensando». Una pregunta que
  // espera SÍ es algo (va fuera de los pasos, en su tarjeta): si Len empieza
  // preguntando, sin texto ni pasos antes, sin esto no se pintaba nada.
  if (streaming && !hasSteps && text.length === 0 && !liveQuestions && !(todos && todos.length > 0) && !turn.liveWidget && !turn.permissions?.length) return null;

  return (
    <TurnSources.Provider value={sources}>
    {/* `data-chat-row`: an event-task card's «Hecho» goes to the turn it started. */}
    <div className="nc-turn nc-up flex flex-col gap-3" data-last={isLast} data-chat-row={turn.id}>
      {/* No name over every answer: on the right it is you, on the left who answers. Screen readers hear it. */}
      <b className="sr-only">{speaker ? speaker.name : "Len"}</b>
      {!speaker && !samePage && (
        <span className="text-[12.5px] fg-faint">{turn.page ? `/${turn.page}` : t("turn.homePage")}</span>
      )}
      {hasSteps && <StepsCard turn={turn} projectId={projectId} onOpenFile={openFile} esApp={esApp} {...(speaker ? { speakerName: speaker.name } : {})} />}
      {/* LOS VISUALES (spec local 2026-10-16): el texto con sus visuales donde los puso Len. */}
      {speaker && !speaker.plain && text.length > 0 ? (
        // What she says is a bubble, as what her owner says is (tokens.css tints the owner's); with an edge, because
        // the light theme's bubble and ground are ~1.1:1. Its time goes under it.
        <div className="flex max-w-[88%] flex-col items-start gap-1 self-start">
          <div data-her-bubble="" className="rounded-[20px] border bd bg-elev px-4 py-2.5">
            <LenReply turn={turn} text={text} streaming={streaming} paths={paths} onOpenFile={openFile} {...(onContinue ? { onPrompt: onContinue } : {})} {...(onVisualState ? { onState: onVisualState } : {})} />
          </div>
          <span data-her-time="" className="pl-1 text-[11px] fg-faint">
            {when}
          </span>
        </div>
      ) : (
        <LenReply turn={turn} text={text} streaming={streaming} paths={paths} onOpenFile={openFile} {...(onContinue ? { onPrompt: onContinue } : {})} {...(onVisualState ? { onState: onVisualState } : {})} />
      )}
      {/* LOS ENTREGABLES DEL TURNO: una tarjeta por pieza, como Claude enseña un artefacto en la conversación. */}
      <ArtifactTurnCards actions={turn.actions} />
      <DeliveredFiles actions={turn.actions} />
      <PlacesMapCards actions={turn.actions} {...(onContinue && turn.userText ? { onRetryWithLocation: () => onContinue(turn.userText) } : {})} />
      {/* «QUIERO UN ASISTENTE» (spec local 2026-11-06-asistente-propio, §4.4): the card Len's create_assistant left. */}
      <AssistantCreateCard actions={turn.actions} projectId={projectId} />
      {/* THE PERSON'S SKILLS (spec local 2026-11-19-agentes-para-todos, §6.6): the review card Len's propose_skills left. */}
      <SkillProposalsCard actions={turn.actions} />
      {/* LEN'S SUBAGENTS: a live card per child this turn launched. */}
      <SubagentCards actions={turn.actions} projectId={projectId} rowId={turn.id} />
      <LocalHelpers actions={turn.actions} />
      {todos && todos.length > 0 && (
        <TodoListView todos={todos} streaming={streaming} continueWith={offer} {...(onContinue ? { onContinue } : {})} />
      )}
      {liveQuestions && (
        <QuestionCard
          projectId={projectId}
          question={questionText(liveQuestions)}
          questions={liveQuestions}
          answer={turn.answeredLive ?? null}
          onAnswer={(answers) => onAnswerQuestion(turn.id, liveQuestions, answers)}
          onDismiss={() => onDismissQuestion(turn.id)}
        />
      )}
      {cancelledQuestions.map((a, i) => (
        <QuestionCard key={`cancelada-${i}`} projectId={projectId} question={questionText(a.preguntas!)} questions={a.preguntas} answer={null} cancelled />
      ))}
      {question !== null && (
        <QuestionCard
          projectId={projectId}
          question={question}
          questions={endedQuestions}
          answer={nextAnswer.answer}
          cancelled={nextAnswer.cancelled}
          onAnswer={!next && isLast && endedQuestions ? (answers) => onAnswerQuestion(turn.id, endedQuestions, answers) : undefined}
          onDismiss={!next && isLast && endedQuestions ? () => onDismissQuestion(turn.id) : undefined}
        />
      )}
      {/* «Ver» y «Comparar» necesitan que el turno escribiera la página que se
          mira, no sólo que empezara en ella (N33). La pastilla de arriba sí va
          por dónde empezó. */}
      {showChanges && !turn.noDocChange && (
        <ChangesCard turn={turn} projectId={projectId} samePage={samePage && wroteOnlyItsOwnPage(turn)} esApp={esApp} />
      )}
      {turn.confirm && (
        <AgentConfirmCard
          projectId={projectId}
          confirm={turn.confirm}
          esApp={esApp}
          onPublished={(url) => {
            onConfirmSettled(turn.id);
            onPublished(url);
          }}
          onCancelled={() => onConfirmSettled(turn.id)}
        />
      )}
      {turn.install && (
        <InstallConfirmCard
          projectId={projectId}
          install={turn.install}
          onInstalled={(title) => {
            onConfirmSettled(turn.id);
            onInstalled?.(title);
          }}
          onCancelled={() => onConfirmSettled(turn.id)}
        />
      )}
      {host?.kind === "local" && onDecide && turn.permissions?.map((asked) => (
        <AskedCard key={asked.id} asked={asked} heading={host.agent.asks} asks={host.agent.wonders} onDecide={onDecide} />
      ))}
      {/* «CONECTAR» (spec local 2026-11-06-conectores-mcp, §5.3): a server Len added to ~/.len/mcp.json waits for you. */}
      {turn.mcpApproval && <McpApprovalCardView card={turn.mcpApproval} />}
      {/* «CREAR» (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): the card Len proposed in this answer. */}
      {ToolCards && <ToolCards projectId={projectId} rowId={turn.id} />}
      {/* A chat proposed or opened in this answer (spec local 2026-12-24-chats-hijos). */}
      {host?.kind === "local" ? host.Proposals && <host.Proposals rowId={turn.id} /> : <ChatProposalCards rowId={turn.id} onOpenChat={onOpenChat} />}
      {turn.respuesta && <AgentReplyCard respuesta={turn.respuesta} labels={labels} />}
      <TurnClose
        turn={turn}
        currentPage={currentPage}
        vote={vote}
        onUndo={onUndo}
        {...(speaker && !speaker.plain ? {} : { when })}
        copyText={text}
        sources={sources}
        onRetry={onRetry}
        onRate={onRate}
        onClearRate={onClearRate}
        esApp={esApp}
        noPage={noPage}
      />
    </div>
    </TurnSources.Provider>
  );
}
