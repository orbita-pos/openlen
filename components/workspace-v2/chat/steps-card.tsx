"use client";

// LOS PASOS DE UN TURNO, en el chat nuevo (plans/new-chat/): «Len hizo 3 pasos ·
// 12 s», plegados cuando el turno cerró bien, como Claude Code y DeepSeek. Cada
// paso es una fila con su icono, su nombre en tu idioma y su detalle; las que
// tienen algo más (la salida de un comando, el motivo de un fallo, qué cubre una
// comprobación) se despliegan, y las de un fichero lo abren en el taller.
//
// Las REGLAS no son de aquí: el nombre, el detalle, el motivo y la cobertura
// son las de `agent-action-card.tsx` (`KNOWN_TOOLS`, `summaryLabel`,
// `coberturaTitle`); cuándo se pliega, `lib/workspace-v2/proceso-del-turno.ts`;
// la salida de la terminal, `SalidaEnLaTarjeta`. Esto sólo cambia la piel.

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  BarChart3,
  Bookmark,
  ChevronRight,
  ExternalLink,
  Eye,
  Globe,
  HelpCircle,
  ImageIcon,
  MessageSquare,
  PenLine,
  Rocket,
  ScanSearch,
  Sparkles,
  SquareTerminal,
  ToggleRight,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { KNOWN_TOOLS, coberturaTitle, reasonLine, summaryLabel, type AgentAction } from "../agent-action-card";
import { sourcesOfActions } from "@/lib/agent/web/sources";
import { LogoStack, SourceRows } from "./sources";
import { SalidaEnLaTarjeta } from "../salida-en-la-tarjeta";
import { avisoDelTurno } from "../panels/turno-cerrado";
import { rutaDeLaTarjeta } from "@/lib/workspace-v2/abrir-fichero";
import { procesoDelTurno } from "@/lib/workspace-v2/proceso-del-turno";
import { activityOf, openQuestionIndex, type Activity } from "./live-status";
import { Lightbox, type GalleryPhoto } from "./photo-gallery";
import { asksTheOwner } from "@/lib/agent/ask-user-question";
import { currentToolName } from "@/lib/agent/tool-renames";
import { isOtherFile } from "@/lib/workspace-v2/step-file";
import { TODO_WRITE } from "@/lib/agent/todo-list";
import { READ_ME, SHOW_WIDGET } from "@/lib/agent/visuals/widget";
import { SUBAGENT_CARD_TOOLS } from "@/lib/agent/subagents/card";

import { LOCAL_FILES } from "./local-steps";
import type { DesignTurn } from "./use-agent-chat";

const ICON_OF: Readonly<Record<Activity, LucideIcon>> = {
  reading: Eye,
  editing: PenLine,
  readingFile: Eye,
  editingFile: PenLine,
  readingVisual: Eye,
  terminal: SquareTerminal,
  photos: ImageIcon,
  image: ImageIcon,
  web: Globe,
  checking: ScanSearch,
  publishing: Rocket,
  remembering: Bookmark,
  results: BarChart3,
  reply: MessageSquare,
  module: ToggleRight,
  undoing: Undo2,
  asking: HelpCircle,
  working: Sparkles,
};

/** Los pasos que se pintan en la tarjeta: la pregunta con la que acaba un turno
 *  va en su propia tarjeta, no como un paso más. */
export function visibleSteps(actions: readonly AgentAction[] | undefined): AgentAction[] {
  const list = actions ?? [];
  // Pieza 3: una contestada dentro del turno (`respuesta`) sí es un paso.
  // Alinear con DeepSeek: una cancelada va en su tarjeta, esté donde esté. Y la
  // que espera, también: aunque otras llamadas de su tanda vayan detrás.
  // La lista de progreso tampoco es un paso: se pinta ella (`TodoListView`).
  const abierta = openQuestionIndex(list);
  // Los visuales tampoco (spec local 2026-10-16-len-inline-visuals): el manual
  // no se narra, como en Claude, y el visual va en la respuesta (`LenReply`).
  // Ni un subagente lanzado, bifurcado o despertado: tiene su tarjeta (`SubagentCards`); uno rechazado sí es un paso.
  return list.filter(
    (a, i) =>
      !(asksTheOwner(a.tool) && a.dismissed) &&
      i !== abierta &&
      a.tool !== TODO_WRITE &&
      a.tool !== READ_ME &&
      a.tool !== SHOW_WIDGET &&
      !(SUBAGENT_CARD_TOOLS.has(a.tool) && a.subagent) &&
      !a.helper &&
      a.tool !== LOCAL_FILES,
  );
}

/** Cuántas tarjetas de la terminal van antes de la `i`-ésima: su posición entre ellas. */
function terminalIndex(actions: readonly AgentAction[], i: number): number {
  return actions.slice(0, i).filter((a) => a.tool === "bash").length;
}

export function StepsCard({
  turn,
  projectId,
  onOpenFile,
  esApp = false,
  speakerName,
}: {
  turn: DesignTurn;
  projectId: string;
  onOpenFile: (path: string) => void;
  /** El proyecto es una app: los pasos que nombran «la página» hablan del código y de la app. */
  esApp?: boolean;
  /** Who took the steps when it isn't Len: the person's own assistant (spec local 2026-11-06-asistente-propio). */
  speakerName?: string;
}) {
  const t = useTranslations("panelsChat");
  const tTools = useTranslations("wsPage");
  const all = turn.actions ?? [];
  const steps = visibleSteps(all);
  const process = procesoDelTurno({
    status: turn.status,
    enServidor: turn.enServidor,
    // A5: un turno que, al recargar, paró por un error tampoco se pliega como bueno.
    cortado: turn.cortado || avisoDelTurno(turn, () => "")?.cortado,
    avisoTurno: turn.avisoTurno,
    pasos: steps.length,
    startedAt: turn.startedAt,
    appliedAt: turn.appliedAt,
  });
  // While he works it is ONE line too (the step he is on); it opens by itself only when a turn ends badly.
  const foldable = process.plegable || turn.status === "streaming";
  const [open, setOpen] = useState(!foldable);
  const box = useRef<HTMLDivElement>(null);
  const before = useRef(foldable);
  useEffect(() => {
    if (foldable === before.current) return;
    before.current = foldable;
    if (!foldable) {
      setOpen(true);
      return;
    }
    // Se pliega solo al cerrar bien, salvo que el foco esté dentro.
    const focus = typeof document === "undefined" ? null : document.activeElement;
    if (focus && box.current?.contains(focus)) return;
    setOpen(false);
  }, [foldable]);

  if (steps.length === 0) return null;
  const running = turn.status === "streaming";
  const hasWarn = steps.some((a) => a.status === "warning" || a.status === "error");
  const title = speakerName
    ? running
      ? t("ownAssistant.speaker.working", { name: speakerName })
      : t("ownAssistant.speaker.steps", { count: steps.length, name: speakerName })
    : running
      ? t("newChat.steps.running")
      : t("newChat.steps.done", { count: steps.length });

  // The step he is on (or the last one), in words.
  const current = [...steps].reverse().find((a) => a.status === "running") ?? steps[steps.length - 1]!;
  const currentDetail = summaryLabel(current, tTools);
  const sources = sourcesOfActions(steps);

  return (
    <div className="flex min-w-0 flex-col items-stretch">
      <button type="button" aria-expanded={open} onClick={() => setOpen((x) => !x)} className="nc-work group w-fit">
        {sources.length > 0 && <LogoStack sources={sources} />}
        {hasWarn && !running && <AlertTriangle size={14} className="nc-warn shrink-0" />}
        {running ? (
          <>
            <span className="sr-only">{title}</span>
            <span aria-hidden className="nc-shimmer min-w-0 truncate">
              {stepLabel(current, tTools, esApp)}
              {currentDetail && current.status === "running" ? ` ${currentDetail}` : ""}
            </span>
          </>
        ) : (
          <span className="min-w-0 truncate">{title}</span>
        )}
        <ChevronRight
          size={14}
          className={`shrink-0 fg-faint transition-transform duration-300 motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
        />
      </button>
      <div className="nc-fold" data-open={open}>
        <div>
          <div ref={box} className="pb-1 pt-1">
            {steps.map((a, i) => (
              <StepRow
                key={`${a.tool}-${i}`}
                action={a}
                onOpenFile={onOpenFile}
                esApp={esApp}
                {...(a.tool === "bash"
                  ? { terminal: { projectId, turnId: turn.id, indice: terminalIndex(all, all.indexOf(a)) } }
                  : {})}
              />
            ))}
          </div>
        </div>
      </div>
      <StepScreenshots urls={steps.flatMap((a) => a.screenshots ?? [])} {...(speakerName ? { speakerName } : {})} />
      <StepRecordings urls={steps.flatMap((a) => (a.recording ? [a.recording] : []))} />
    </div>
  );
}

/** LO QUE VIO LEN: las capturas de sus pasos, fuera del pliegue (Jesús, 29/10:
 *  «que se vea siempre»). Como en Claude Code, son las mismas que recibió el
 *  modelo; una miniatura la abre en grande. */
function StepScreenshots({ urls, speakerName }: { urls: readonly string[]; speakerName?: string }) {
  const t = useTranslations("panelsChat");
  const [open, setOpen] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  if (urls.length === 0) return null;
  const caption = (number: number, total: number) =>
    speakerName
      ? t("ownAssistant.speaker.sawCaption", { number, total, name: speakerName })
      : t("newChat.steps.screenshotCaption", { number, total });
  const photos: GalleryPhoto[] = urls.map((url, i) => ({ url, alt: caption(i + 1, urls.length) }));
  return (
    <div
      data-step-screenshots=""
      role="group"
      aria-label={speakerName ? t("ownAssistant.speaker.saw", { name: speakerName }) : t("newChat.steps.screenshots")}
      className="mt-1.5 flex flex-wrap gap-2"
    >
      {photos.map((p, i) => (
        <button
          key={`${p.url}-${i}`}
          type="button"
          aria-label={t("newChat.steps.openScreenshot", { number: i + 1 })}
          onClick={(e) => {
            opener.current = e.currentTarget;
            setOpen(i);
          }}
          className="group overflow-hidden rounded-[12px] bg-app ring-1 ring-[color:var(--nc-line)]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={p.url}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="block h-[72px] w-auto max-w-[160px] object-cover object-top transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
          />
        </button>
      ))}
      {open !== null && (
        <Lightbox
          photos={photos}
          index={open}
          onIndex={setOpen}
          withCredit={false}
          onClose={() => {
            setOpen(null);
            queueMicrotask(() => opener.current?.focus());
          }}
        />
      )}
    </div>
  );
}

/** THE RECORDING OF A VISIT (`use_page record: true`, spec local 2026-12-16-grabacion-de-la-visita): the GIF with
 *  the clicks marked that Claude in Chrome's `gif_creator` makes for the person. Shown playing, outside the fold:
 *  it is made for the owner to watch (Len never sees it); a click opens it large. */
function StepRecordings({ urls }: { urls: readonly string[] }) {
  const t = useTranslations("panelsChat");
  const [open, setOpen] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  if (urls.length === 0) return null;
  const photos: GalleryPhoto[] = urls.map((url, i) => ({ url, alt: t("newChat.steps.recordingCaption", { number: i + 1, total: urls.length }) }));
  return (
    <div data-step-recordings="" role="group" aria-label={t("newChat.steps.recordings")} className="mt-1.5 flex flex-wrap gap-2">
      {photos.map((p, i) => (
        <button
          key={`${p.url}-${i}`}
          type="button"
          aria-label={t("newChat.steps.openRecording", { number: i + 1 })}
          onClick={(e) => {
            opener.current = e.currentTarget;
            setOpen(i);
          }}
          className="overflow-hidden rounded-[12px] bg-app ring-1 ring-[color:var(--nc-line)]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url} alt={p.alt} loading="lazy" decoding="async" draggable={false} className="block h-auto w-full max-w-[360px]" />
        </button>
      ))}
      {open !== null && (
        <Lightbox
          photos={photos}
          index={open}
          onIndex={setOpen}
          withCredit={false}
          onClose={() => {
            setOpen(null);
            queueMicrotask(() => opener.current?.focus());
          }}
        />
      )}
    </div>
  );
}

// Los que en una página dicen «la página» (ensayo de caja del 09/10).
const APP_TOOL_LABELS = new Set(["Read", "Edit", "MultiEdit", "Write", "Glob", "view_page", "use_page"] as const);
type AppToolLabel = typeof APP_TOOL_LABELS extends Set<infer T> ? T : never;
/** A deliverable's own files (a deck, a dashboard, a video…) live in /.len/artifacts/<id>/: they are not the page
 *  nor the app's code, and the step says so (real trial, 21/10: «Escribiendo la página .len/artifacts/…»). */
const ARTIFACT_FILE_TOOLS = new Set(["Read", "Edit", "MultiEdit", "Write"] as const);
type ArtifactToolLabel = typeof ARTIFACT_FILE_TOOLS extends Set<infer T> ? T : never;
const isArtifactFile = (path: string) => /^\/?\.len\/artifacts\//.test(path);

/** A step's name, in the reader's language. */
function stepLabel(action: AgentAction, t: ReturnType<typeof useTranslations<"wsPage">>, esApp: boolean): string {
  if (action.label) return action.label;
  // El nombre de hoy: una fila guardada antes del 2026-10-06 trae el de antes
  // (como `agent-action-card.tsx`).
  const tool = currentToolName(action.tool);
  // An installed tool's operation (spec local 2026-11-04-herramientas-hechas-por-len, §4.7), named as Claude Code
  // shows an MCP tool: «server - operation (MCP)».
  const mcp = /^mcp__(.+?)__(.+)$/.exec(action.tool);
  return mcp
    ? `${mcp[1]} - ${mcp[2]} (MCP)`
    : !KNOWN_TOOLS.has(tool)
    ? action.tool
    : ARTIFACT_FILE_TOOLS.has(tool as ArtifactToolLabel) && isArtifactFile(action.summary)
      ? t(`agent.toolArtifact.${tool as ArtifactToolLabel}`)
    : esApp && APP_TOOL_LABELS.has(tool as AppToolLabel)
      ? t(`agent.toolApp.${tool as AppToolLabel}`)
    : ARTIFACT_FILE_TOOLS.has(tool as ArtifactToolLabel) && isOtherFile(action.summary)
      ? t(`agent.toolFile.${tool as ArtifactToolLabel}`)
      : t(`agent.tool.${tool}`);
}

/** Why it failed, in the line itself. Its number says little when something else was said. */
function firstLine(output: string | undefined): string | undefined {
  const lines = (output ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => !/^Exit code \d+$/.test(l)) ?? lines[0];
}

export function StepRow({
  action,
  terminal,
  onOpenFile,
  esApp = false,
}: {
  action: AgentAction;
  terminal?: { projectId: string; turnId: string; indice: number };
  onOpenFile: (path: string) => void;
  esApp?: boolean;
}) {
  const t = useTranslations("wsPage");
  const [open, setOpen] = useState(false);
  const label = stepLabel(action, t, esApp);
  const detail = summaryLabel(action, t);
  const coverage = coberturaTitle(action, t);
  // Qué porqué y en qué color: `reasonLine` (N41) — en rojo, nunca lo que leyó el modelo.
  const reason = reasonLine(action, t);
  const Icon = ICON_OF[activityOf(action.tool)];
  const tone = action.status === "error" ? "bad" : action.status === "warning" ? "warn" : undefined;
  const isTerminal = action.tool === "bash" && terminal !== undefined && action.status !== "running";
  // Lo que se despliega: la salida del comando, el motivo entero o qué cubre
  // la comprobación. Un fallo NUNCA se esconde detrás de un clic: su motivo
  // va también en la línea.
  const expandable = isTerminal || Boolean(action.output) || Boolean(reason) || Boolean(coverage);
  const path = action.status !== "running" ? rutaDeLaTarjeta(action) : null;

  const row = (
    <>
      <Icon size={16} className={`shrink-0 ${tone === "bad" ? "nc-bad" : tone === "warn" ? "nc-warn" : ""}`} />
      <span className={`${action.label ? "min-w-0 truncate" : "max-w-full shrink-0 break-words"} ${action.status === "running" ? "nc-shimmer" : "fg"}`}>{label}</span>
      <span className={`min-w-0 flex-1 truncate ${tone === "warn" ? "nc-warn" : "fg-muted"}${action.tool === "bash" ? " font-mono text-[12px]" : ""}`}>
        {action.status === "error" && action.tool !== "bash" ? [t("agent.failed"), reason ?? firstLine(action.output)].filter(Boolean).join(" · ") : detail}
      </span>
      {/* LA TERMINAL QUE FALLA ENSEÑA SU COMANDO, como Claude Code (`Bash(ls /x)`
          y debajo «Exit code 2»): sólo «falló» no decía QUÉ falló, y un `ls` de
          una carpeta que aún no existe parecía una avería (humo del 06/10). El
          comando cede al truncar; el «falló», no. Su salida y su código, al
          desplegar. Como `agent-action-card.tsx`. */}
      {action.status === "error" && action.tool === "bash" ? (
        <span className="shrink-0 fg-muted text-[12px]">{t("agent.failed")}</span>
      ) : null}
      <span className="flex shrink-0 items-center gap-1.5 text-[11.5px] fg-faint">
        {action.status === "running" ? (
          <span className="nc-spin" />
        ) : action.status === "done" ? null : (
          <AlertTriangle size={14} className={tone === "bad" ? "nc-bad" : "nc-warn"} />
        )}
        {path ? (
          <ExternalLink size={12} className="opacity-0 transition-opacity group-hover:opacity-100" />
        ) : expandable ? (
          <ChevronRight size={12} className={`transition-transform duration-300 ${open ? "rotate-90" : ""}`} />
        ) : null}
      </span>
    </>
  );

  if (path) {
    return (
      <button
        type="button"
        onClick={() => onOpenFile(path)}
        title={reason || coverage || t("agent.abrirFichero")}
        className="group nc-step nc-up w-full text-left hover:text-[color:var(--fg)]"
      >
        {row}
      </button>
    );
  }
  if (!expandable) {
    return (
      <>
        <div className="nc-step nc-up w-full">{row}</div>
        {action.sources && action.sources.length > 0 && (
          <div className="mb-2 mt-1 pl-[26px]">
            <SourceRows sources={action.sources} />
          </div>
        )}
      </>
    );
  }
  return (
    <div className="nc-up">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((x) => !x)}
        className="nc-step w-full text-left hover:text-[color:var(--fg)]"
      >
        {row}
      </button>
      <div className="nc-fold" data-open={open}>
        <div>
          {open && (
            <div className="pb-2.5 pl-[26px]">
              {isTerminal && terminal ? (
                <div className="nc-soft overflow-hidden [&>div]:border-t-0">
                  <SalidaEnLaTarjeta
                    donde={terminal}
                    resumen={action.summary}
                    fallo={action.status === "error"}
                    onAbrirFichero={onOpenFile}
                  />
                </div>
              ) : null}
              {action.output ? (
                <pre tabIndex={0} className="rounded-[12px] bg-elev ring-1 ring-[color:var(--nc-line)] nice-scroll max-h-[22rem] overflow-auto whitespace-pre-wrap break-words px-3.5 py-2.5 font-mono text-[12px] leading-[1.5] fg-muted">
                  {action.output}
                </pre>
              ) : null}
              {reason ? (
                <div className="mt-1 break-words text-[13px] leading-snug fg-muted">
                  {reason}
                </div>
              ) : null}
              {coverage && !reason ? (
                <p className="mt-1 whitespace-pre-line text-[13px] leading-snug fg-muted">{coverage}</p>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
