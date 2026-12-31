import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { accesoAlProyecto, puede } from "@/lib/projects/acceso";
import { conAutor } from "@/lib/projects/autor-del-cambio";
import { hiloDelProyecto, mencionesValidas, personasDelProyecto, respuestaDeLen } from "@/lib/projects/hilos";
import { apuntarMencionesDelTurno, nombresDeUsuarios, proyectoCompartido } from "@/lib/projects/chat-equipo";
import { mencionesDe } from "@/lib/workspace-v2/menciones";
import { launchSubagentNoticeTurn, registrarCorredorDeTurnos, type EmailRequest, type PedidoDelHilo, type ScheduledRequest, type TelegramRequest } from "@/lib/agent/turnos-desde-el-servidor";
import { isUnattendedTurn } from "@/lib/agent/unattended";
import { cabeEnElTope, margenDeMiembros, sumarGasto } from "@/lib/projects/miembros";
import { correoDelUsuario } from "@/lib/movil/llaves";
import type { InlineImage } from "@/lib/ai-gateway";
import { createAgentBrain } from "@/lib/agent/brain";
import { assistantSystemPrompt, assistantTools } from "@/lib/assistants/agent";
import { agentPreloads, loadAgentOf, warnBrokenAgentFile } from "@/lib/assistants/agent-file";
import { emailAgentNote } from "@/lib/assistants/messages/note";
import { relatedAgentsLine } from "@/lib/assistants/messages/policy";
import { relatedAgentsOf, type RelatedAgent } from "@/lib/assistants/messages/related";
import { claimRideAlongForAgent, claimRideAlongForLen, giveBackRideAlong, type HeldMessages } from "@/lib/assistants/messages/ride-along";
import { MESSAGE_AGENT_DECLARATION, MESSAGE_LEN_DECLARATION } from "@/lib/assistants/messages/tool";
import { ARTIFACT_DATA, PUBLISH_ARTIFACT } from "@/lib/len-artifacts/tools";
import { changedSince, artifactChangesLine, watchLenArtifactChanges } from "@/lib/len-artifacts/changes";
import { lenArtifactsEnabled } from "@/lib/len-artifacts/enabled";
import { lenArtifactsOf, type LenArtifactRow, type LenArtifactScope } from "@/lib/len-artifacts/store";
import { isSpaceData } from "@/lib/space/types";
import { ASK_LEN_DECLARATION } from "@/lib/assistants/ask-len";
import { createChat, resolveChat, touchChat } from "@/lib/agent-chats/store";
import { childChatsEnabled } from "@/lib/agent-chats/children/enabled";
import { startChatDeclaration } from "@/lib/agent-chats/children/tool";
import { childTurnEnded } from "@/lib/agent-chats/children/settle";
import { otherChatWorkingLine } from "@/lib/agent-chats/concurrency";
import { maybeTitleChat } from "@/lib/agent-chats/title";
import { LIST_CHATS_DECLARATION, MESSAGE_CHAT_DECLARATION } from "@/lib/agent-chats/peer-messages/tool";
import { claimPeerRideAlong, giveBackPeerRideAlong, type HeldPeerMessages } from "@/lib/agent-chats/peer-messages/ride-along";
import { CREATE_ASSISTANT } from "@/lib/assistants/create-tool";
import { assistantsEnabled } from "@/lib/assistants/enabled";
import { projectsOfAssistant, startedProjectsOf, startedTitleOf, titlesOf, type ServedProject, type StartedProject } from "@/lib/assistants/projects";
import { STARTED_TEXT_MAX, startedMemoryFiles } from "@/lib/assistants/started-text";
import { viewingLine, type ViewingProject } from "@/lib/assistants/viewing";
import { ASSISTANT_PROJECTS_PATH, PROJECTS_TEXT_MAX, projectsText } from "@/lib/assistants/projects-text";
import { assistantById, claimOpening, markAssistantNoticesHeard, releaseOpening, readyAssistantNotices, type AssistantRow } from "@/lib/assistants/store";
import { noticeText, type ReadyNotice } from "@/lib/assistants/notices";
import { createStepRecorder } from "@/lib/agent/telemetry/step-recorder";
import { flushOnExit } from "@/lib/agent/exit-flush";
import { SUBAGENT_TOOL, subagentsEnabled } from "@/lib/agent/subagents/enabled";
import { agentListingMessage } from "@/lib/agent/subagents/agent-listing";
import { SUGGEST_CONNECTORS_TOOL } from "@/lib/mcp-connectors/tool-names";
import { connectorToolsMessage } from "@/lib/mcp-connectors/tools-delta";
import { localTeamPossible } from "@/lib/agent/local-team/enabled";
import { isForeignCall } from "@/lib/agent/local-team/foreign-text";
import { createDeviceLauncher } from "@/lib/agent/local-team/launcher";
import { teamOfTurn } from "@/lib/agent/local-team/of-turn";
import { localAgentTypes } from "@/lib/agent/local-team/types";
import { createSubagentLauncher, type RunnerIO } from "@/lib/agent/subagents/run";
import { sparkSubagentsAvailable } from "@/lib/agent/subagents/spark";
import { createTurnSpend } from "@/lib/agent/subagents/spend";
import { hasNotices, liveCount, liveInChat, noticeTurnPending, setNoticeTurnPending, takeNotices, waitForNoticeOrIdle } from "@/lib/agent/subagents/registry";
import { createRun, markNoticeDelivered, reopenRun, runOfCurrentConversation, runsOfCurrentConversation, saveProgress, settleRun, setWorktree, setWorktreeOutcome } from "@/lib/agent/subagents/store";
import { addAgentWorktree, finishAgentWorktree } from "@/lib/agent/subagents/worktree";
import { createStepStore, type StepStore } from "@/lib/agent/telemetry/step-store";
import { drizzleStepStoreDb } from "@/lib/agent/telemetry/step-store-db";
import { billedUsage, preferredProviderFrom, withForgiven } from "@/lib/agent/provider-billing";
import { noteTurn } from "@/lib/agent/provider-health";
import { resolveRoleProviders } from "@/lib/ai/providers";
import { takeTypesAndLint } from "@/lib/agent/types-and-lint";
import { credencialDelTurno, faltaCredencial } from "@/lib/ai/turn-credentials";
import {
  getCreditState,
  noCreditsMessage,
  chargeCredits,
  recordUncharged,
  creditsForUsage,
  creditsForTurnMode,
  techoDelTurno,
  NEAR_TURN_CAP_RATIO,
} from "@/lib/credits";
import type { LedgerEntry, LedgerOutcome } from "@/lib/credit-ledger";
import { stripOpIds } from "@/lib/html-ops";
import { seleccionDelLienzo } from "@/lib/agent/seleccion-del-lienzo";
import { parseMentions, resolveMentions } from "@/lib/mentions/resolve";
import { buildFunctionDeclarations, stripArtifactEyes } from "@/lib/agent/catalog";
import { resolveAgentTypes } from "@/lib/agent/subagents/agent-registry";
import { functionsEnabled } from "@/lib/functions/engines";
import { scriptDelDocumento } from "@/lib/page-engine/conservar-scripts";
import { persistPage } from "@/lib/page-engine/persist";
import { buildAgentMessages } from "@/lib/agent/context";
import { userWritingLanguage } from "@/lib/agent/user-language";
import { formaDelTurno, lineaDeForma } from "@/lib/agent/forma-del-turno";
import {
  creaGrabadora,
  directorioDeGrabacion,
  nombreDeFichero,
} from "@/lib/agent/grabacion";
import { MEMORIA_TIMEOUT_MS, getUserMemoryBounded } from "@/lib/agent/user-memory";
import { gitEnabled } from "@/lib/git/enabled";
import { conPlazo } from "@/lib/agent/con-plazo";
import { memoriaSembrada } from "@/lib/agent/ficheros/memoria";
import { ASSISTANT_CUSTOMERS, ASSISTANT_MEMORY, MEMORY_INDEX, PROJECT_LEN_MD, noteNameOf } from "@/lib/agent/ficheros/len-md";
import { MEMORY_INDEX_MAX, buildMemoryIndex, serializeNote } from "@/lib/agent/memory/note";
import { PROJECT_MEMORY_MAX, foldMemoryDigests, memoryMessageForTurn } from "@/lib/agent/memory/memory-messages";
import { bundledSkills } from "@/lib/agent/skills/bundled";
import { catalogBudgetChars, foldSkillsDigest, personalSkillsReminder, skillCatalogMessage } from "@/lib/agent/skills/catalog-message";
import { skillsEnabled } from "@/lib/agent/skills/enabled";
import { EMPTY_SKILL_SET, resolveSkills } from "@/lib/agent/skills/registry";
import { foldLoadedSkills, foldSkillDigests, renderSkillContent, skillDigest, skillDigestsToSave } from "@/lib/agent/skills/tool";
import { invokedSkillNames, withInvokedSkills } from "@/lib/agent/skills/invocation";
import { cleanVisualStates, heldVisualStates, visualStatesReminder, type HeldVisualState } from "@/lib/agent/visuals/model-context";
import { SHOW_WIDGET } from "@/lib/agent/visuals/widget";
import { widgetIdOf } from "@/lib/visuals/widget-id";
import { isFolderPath } from "@/lib/agent/ficheros/folder";
import { leerFichero, sinOpIds } from "@/lib/agent/ficheros/sitio";
import {
  NO_CABE,
  picturesOldestFirst,
  screenshotAddresses,
  historialDesdeLaBase,
  lastModelCallEndedAt,
  leidosSembrados,
  savedReadState,
  stateOnlyTranscript,
  transcripcionParaGuardar,
  compactionMarkForStorage,
  type FilaDelHistorial,
  type HistoryReader,
  type MensajeDelHistorial,
  type TranscripcionGuardada,
} from "@/lib/agent/transcripcion";
import { conseguirFotos, fotosQueCaben, photoAddress } from "@/lib/agent/fotos-de-la-conversacion";
import { readProjectFileBytes } from "@/lib/backend/files";
import { ROW_USER_TEXT_MAX } from "@/lib/projects/chat-limits";
import { clearPendingIdleSummaries, filasParaElHistorialConEquipo, guardarMarcaDelTurno, lastTurnOfTheConversation, latestTodoListForChat, ownerWordsOfConversation, promoteIdleSummary, turnosParaElHistorial, widgetsOfConversation } from "@/lib/projects/chat";
import { COLD_TRIM_MARK, isColdReturn, type ColdTrimMark } from "@/lib/agent/cold-return";
import { armIdleSummary, cancelIdleSummary, idleSummaryDeadlineMs, idleSummaryDelayMs, idleSummaryEnabled, idleSummaryMinTokens } from "@/lib/agent/idle-summary";
import { clearSideQuestionSnapshot, setLiveSideQuestionSnapshot, setWarmSideQuestionSnapshot } from "@/lib/agent/side-question-cache";
import { applyScreenshotBudget } from "@/lib/agent/screenshots-in-context";
import { idleSummaryJobFor } from "@/lib/agent/idle-summary-job";
import { captureIdleSummaryJob } from "@/lib/agent/idle-summary-capture";
import { sinceLastTurn, timeContext } from "@/lib/agent/time-context";
import { todosForTurn } from "@/lib/agent/todo-list";
import { plegarEquipo } from "@/lib/agent/plegar-equipo";
import { neutralizarMarcas, quienPide } from "@/lib/agent/equipo";
import { MAX_PHOTOS_PER_MESSAGE, photosForRow, photosOf, type ChatPhoto } from "@/lib/projects/chat-photos";
import { attachmentPath, filesOf, isModelFile, isVideoFile, kindFromName, kindOf, MAX_FILES_PER_MESSAGE, MAX_MODEL_BYTES, MAX_PDF_BYTES, MAX_VIDEO_BYTES, modelKindFromName, videoKindFromName, type AttachedFile, type AttachedKind } from "@/lib/projects/chat-files";
import { readAttachmentBytes } from "@/lib/agent/attachment-bytes";
import { renderPdfPages } from "@/lib/agent/pdf-pages";
import type { Message } from "@/lib/ai-gateway";
import { ESFUERZOS } from "@/lib/agent/esfuerzo";
import { DYNAMIS_MAX_OUTPUT_TOKENS, modeOfTurn, type AgentMode } from "@/lib/agent/dynamis";
import { FREE_TURN_CENTICREDITS } from "@/lib/agent/free-len/policy";
import { beginFreeTurn, freeStanding, type FreeTurn } from "@/lib/agent/free-len/turn";
import { resolveCompaction, type CompactionPolicy } from "@/lib/agent/compaction/policy";
import { MINI_COMPACTION_POLICY, servedByOf } from "@/lib/agent/len-mini";
import { parseCompactCommand } from "@/lib/agent/compaction/manual";
import type { CompactionMark } from "@/lib/agent/compaction/mark";
import { POST_COMPACT_MAX_FILES, restoredFilesMessage } from "@/lib/agent/compaction/restore-files";
import { restoredSkills } from "@/lib/agent/compaction/restore-skills";
import { CHARS_PER_TOKEN, estimateTokens } from "@/lib/agent/compaction/estimate";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import { SPILL_MAX_INLINE_TOKENS } from "@/lib/agent/compaction/spill";
import { NOMBRE_BASH, terminalEncendida } from "@/lib/agent/terminal/declaracion";
import { getEsfuerzoGuardado } from "@/lib/agent/esfuerzo-guardado";
import { ZONA_SIN_DATO, zonaValida } from "@/lib/resultados/zona";
import { guardarZona, leerZona } from "@/lib/resultados/zona-guardada";
import { getClientIp, getUserPlan } from "@/lib/limits";
import { sandboxCenticredits, sandboxLedgerEntry } from "@/lib/agent/sandbox/billing";
import type { ScheduledTasksDeps } from "@/lib/agent/schedule-tools";
import { scheduleEnabled } from "@/lib/scheduled-tasks/enabled";
import { eventTasksEnabled } from "@/lib/event-tasks/enabled";
import { eventTasksToolDeps } from "@/lib/event-tasks/tool-deps";
import { createTask, deleteTask, listTasks, updateTask } from "@/lib/scheduled-tasks/store";
import { getVersionHtml, listVersions } from "@/lib/projects/versions";
import { loQueCambioElDueno } from "@/lib/agent/cambios-del-dueno";
import { cambiosParaElAgente } from "@/lib/projects/cambios-para-el-agente";
import { runAgentLoop, TOOL_OUTCOME_UNKNOWN, type AgentErrorCode, type AgentLoopResult } from "@/lib/agent/loop";
import { isAssistantRequestOrigin, isChatPeerOrigin, isLenMessageOrigin, isToolCreationOrigin, type ToolCreationOrigin } from "@/lib/projects/types";
import { randomUUID } from "node:crypto";
import { artifactsEnabled, getArtifactRuntime } from "@/lib/artifacts/runtime";
import { availableArtifactKinds } from "@/lib/artifacts/capabilities";
import { createArtifactAgent } from "@/lib/artifacts/tools";

import { abrirTurno, cerrarTurno, esperarRespuesta, hayTurnoVivoEnElProyecto, leerDireccionConAviso, leerMensajesDeChat, noteWidgetDrawn, rondaSiguiente, queuedDirections, setVisualStates, visualStatesOf, otherLiveChatOfProject, hayTurnoVivoEnElChat } from "@/lib/agent/direcciones";
import { ASK_USER_TIMEOUT_MS, asksTheOwner, type UserQuestion } from "@/lib/agent/ask-user-question";
import { materializeSystemUpdates, planInHistoryEnabled, planModeFromRows, resolveTurnPlanMode, systemUpdateFor, withPlanSection } from "@/lib/agent/plan-mode";
import {
  GoalError,
  blockGoal,
  createGoal,
  goalFromRows,
  goalRoundPrompt,
  pauseGoal,
  resumeGoal,
  startRound,
  type GoalSnapshot,
} from "@/lib/agent/goal";
import { armGoal, disarmGoal, goalActivation } from "@/lib/agent/goal-activation";
import { crearDiarioDelTurno } from "@/lib/agent/diario-del-turno";
import { corteDelTurno, crearRegistroDelTurno } from "@/lib/agent/registro-del-turno";
import {
  abrirFilaDelTurno,
  avanceDelTurno,
  quitarFilaDelTurno,
  registrarTurnoDelServidor,
} from "@/lib/projects/chat";
import { crearAvance } from "@/lib/agent/avance-del-turno";
import { avisoDelTurno } from "@/lib/agent/aviso-del-turno";
import { streamWithRetry } from "@/lib/agent/retry";
import { conSenales, relojDeSilencio } from "@/lib/agent/reloj-de-silencio";
import { realDeps, runAgentTool, summarizeProjectState, type AgentDeps, type AgentSession } from "@/lib/agent/tools";
import { cerrarTerminalDeLaSesion, settleSessionTerminal } from "@/lib/agent/terminal/herramienta";
import { TurnSandbox, holderOf } from "@/lib/agent/sandbox/choose";
import { realTerminalFor } from "@/lib/agent/sandbox/config";
import { cargarFicherosDeLaTerminal } from "@/lib/agent/herramientas-de-ficheros";
import { saveWorktreeIntoDraft } from "@/lib/agent/subagents/worktree-save";
import { cambiosEntreFotos } from "@/lib/agent/cambios-del-turno";
import { cambiosDelTurnoParaDeshacer, conForma } from "@/lib/projects/deshacer-turno-plan";
import { addChangesToTurn, guardarCambiosDelTurno } from "@/lib/projects/deshacer-turno";
import { nacerComoApp } from "@/lib/projects/nacer-como-app";
import { unifiedProjectEnabled } from "@/lib/projects/unified-enabled";
import { bornAsGame } from "@/lib/projects/born-as-game";
import { bornAsTool } from "@/lib/projects/born-as-tool";
import { bornAsTheme } from "@/lib/projects/born-as-theme";
import { themesEnabled } from "@/lib/themes/enabled";
import { toolCardStatusNotice } from "@/lib/tools/cards/notice";
import { toolsEnabled } from "@/lib/tools/enabled";
import { connectorsEnabled } from "@/lib/mcp-connectors/enabled";
import { mergeMcpDeclarations } from "@/lib/mcp-connectors/turn";
import { gamesEnabled } from "@/lib/games/enabled";
import { suggestionsOfferedTo } from "@/lib/tools/suggestions";
import { DECLARACION_PROPOSE_ACTION } from "@/lib/tools/cards/propose";
import { declarationsOfTool } from "@/lib/agent/tool-mode";
import { declarationsOfSpace } from "@/lib/space/posture";
import { declarationsOfTheme } from "@/lib/themes/posture";
import { parseDesignRequest } from "@/lib/agent/design-request";
import { designBlock } from "@/lib/agent/design-block";
import { captureDesignElements, storeDesignCaptures } from "@/lib/agent/design-screenshots";
import { storeStepScreenshots } from "@/lib/agent/capture-storage";
import { vistaConCarpeta, vistaParaMedir } from "@/lib/lienzo/documento";
import { observarPagina } from "@/lib/agent/verify";
import { closeBrowserTab, usarPagina } from "@/lib/agent/usar-pagina";
import {
  createVisualQualityRendererPool,
  renderVisualQualityViewports,
  type VisualQualityRenderOptions,
  type VisualQualityRendererPool,
  type VisualQualityViewports,
} from "@/lib/ai/visual-quality-renderer";
import {
  sanearHistorial,
  ventanaVisibleDe,
} from "@/lib/agent/historial-saneado";
import { medirUnaVezPorDocumento } from "@/lib/ai/medir-una-vez";
import { recordAgentEyes } from "@/lib/ai/quality-metrics";
import { jsonResponse, sseChannel } from "@/lib/ai/sse";
import { MAX_PROMPT } from "@/lib/workspace-v2/comentarios-de-lineas";

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/agent — the OpenLen Agent's agentic loop (F1 Task 9).
//
// Body: { projectId, prompt, history?, attachedImage?, attachedImages?, scope? }
// attachedImage/scope validated with the same limits/posture as
// /api/templates/ai-design (F2 Task 8) — see the constants + validation
// block below.
//
// Streams Server-Sent Events as the model reasons + calls tools:
//   - text   { text }                                — assistant prose delta
//   - action { tool, status, summary }                — tool call lifecycle
//   - html   { html }                                 — refreshed doc after editar_pagina
//   - done   { turns, toolCalls }                      — terminal, synthesized by
//                                                        THIS route (runAgentLoop
//                                                        never emits its own `done`)
//   - error  { message, code? }                        — code (F2-T10) lets
//                                                        the panel localize;
//                                                        message stays as the
//                                                        Spanish fallback.
//
// Aqui decia «Provider: Gemini Flash only»; Gemini salio de los cuatro papeles
// el 2026-08-28. Quien razona lo elige `model-policy.ts`. Las tool calls
// (Read / Edit / Write, y las del catálogo) do the heavy lifting; the model itself
// only needs to reason + dispatch, so there's no Pro tier here (unlike
// ai-design, which lets the user pick).
// ─────────────────────────────────────────────────────────────────────────────

export const runtime = "nodejs";

/** What only the project's owner is offered: a member's turn leaves these out of its list. */
const ONLY_THE_OWNERS: ReadonlySet<string> = new Set([CREATE_ASSISTANT, PUBLISH_ARTIFACT, ARTIFACT_DATA]);

// ⚰️ Aquí vivía `TURNOS_DEL_HISTORIAL = 12`, una ventana fija: el turno más viejo
// caía a CADA turno nuevo y la petición dejaba de coincidir desde el principio,
// sin caché. Luego fue `turnosQueSeQuedan`, a saltos; desde A11 entra la charla
// entera desde la última marca de resumen (`turnosParaElHistorial`).
const ENCODER = new TextEncoder();

/** LA CAPA 0 DE LEN 3.1: UN almacén de filas por proceso, no uno por turno — es
 *  quien recuerda que ya podó hoy (poda como mucho una vez cada 24 h). */
let almacenDePasos: StepStore | null = null;
const stepStore = (): StepStore => (almacenDePasos ??= createStepStore(drizzleStepStoreDb, { log: console.warn }));
/** GIT (spec local 2026-10-15-git-for-len, §5): the status block waits this long at most;
 *  without it the turn goes on. */
const GIT_STATUS_TIMEOUT_MS = 2_000;
// ⚰️ Aquí vivía `STREAM_TIMEOUT_MS = 360_000`, un reloj de PARED: el turno se
// abortaba a los 6 minutos trabajara o no. Retirado con los topes (H1,
// 2026-09-25): Claude Code no pone plazo a un turno. Lo que corta un cuelgue es
// el SILENCIO — `relojDeSilencio` se rearma con cada evento del modelo y con
// cada cosa que se le manda al dueño, y sólo aborta tras `SILENCIO_MS` sin
// ninguna. 3 minutos: más que cualquier llamada sana al modelo o que los ojos
// (un arranque de Chromium y una llamada con visión).
const SILENCIO_MS = 180_000;
// 🔴 CADA CUÁNTO LATE EL TURNO CUANDO NO TIENE NADA QUE DECIR.
//
// El techo de arriba acota un turno ETERNO. Esto acota uno MUDO, que es un
// fallo distinto y el que nos costó un turno de verdad el 2026-09-15: una
// medición que no volvía dejó el stream abierto y callado, y a los 90 segundos
// EXACTOS Caddy cortó la respuesta a medias (`read_timeout 90s` en su
// transporte hacia Next, infra/caddy/Caddyfile). El usuario leyó «network
// error» sobre un turno que había guardado bien.
//
// 15 s da SEIS latidos de margen antes de ese muro. El latido es un comentario
// SSE —sin `data:`— así que no le llega al cliente como nada; la mecánica y su
// porqué viven en `sseChannel` (lib/ai/sse.ts), que es donde tiene que estar
// para que la cuarta superficie no tenga que acordarse.
const LATIDO_MS = 15_000;
// LA VENTANA REAL DEL MODELO en Fireworks (deepseek-v4p1-flash: 1.048.576
// tokens, fireworks.ai/models/deepseek-ai/deepseek-v4p1-flash, leído el
// 04/10/2026). Sólo un turno que no cabe AHÍ se rechaza al empezar. El techo de
// 240.000 que había venía del 07/07, de cuando Len era Gemini Flash
// (`7b38e227`, «Same ceiling as ai-design»).
const MODEL_WINDOW_TOKENS = 1_048_576;
// La salida más grande de los modos (Len y Dynamis piden 65.536: `LOOP_MAX_OUTPUT_TOKENS`
// de brain.ts y `DYNAMIS_MAX_OUTPUT_TOKENS`): el umbral vale para todos.
const MAX_LOOP_OUTPUT_TOKENS = DYNAMIS_MAX_OUTPUT_TOKENS;
const MAX_PROMPT_TOKENS = MODEL_WINDOW_TOKENS - MAX_LOOP_OUTPUT_TOKENS;
// DÓNDE EMPIEZA A COMPACTAR (pieza 2 de Len 2.5): sobre la ventana REAL del
// modelo, como DeepSeek, que deriva su umbral del `contextWindow` del modelo
// (1.000.000 en su catálogo para este mismo DeepSeek-V41-Flash,
// packages/llm/llm-deepseek/src/defaults.ts @ 5badb15). Jesús, 05/10: las dudas
// se deciden como DeepSeek o Claude Code. ⚰️ Era una «ventana efectiva» de
// 240.000 elegida por coste, pendiente de él. El coste de un turno largo lo
// sigue acotando el techo de dinero del turno (`techoDelTurno`).
const COMPACTION_POLICY = resolveCompaction({
  windowTokens: MODEL_WINDOW_TOKENS,
  maxOutputTokens: MAX_LOOP_OUTPUT_TOKENS,
});
// LEN MINI (`lib/agent/len-mini.ts`): a mini turn and its subagents compact as Claude Code does for a 200k
// window (167,000); Len and Odyssey, by the policy above, unchanged.
/** What Len hears when a free turn asks for an image with AI. */
const FREE_NO_IMAGES =
  "editing images with AI is not part of the free Len mini. Use find_photo for a new photo, or tell the user that Len and Len Spark can do it with credits";
const compactionPolicyFor = (mode: AgentMode): CompactionPolicy => (mode === "mini" ? MINI_COMPACTION_POLICY : COMPACTION_POLICY);

// F2 Task 8 — attached image + scope, validated with the SAME limits/posture
// as app/api/templates/ai-design/route.ts (read that file first if editing
// this block): outerHtml is only size-capped (unused otherwise, kept for
// parity/defense-in-depth), hint/path are trimmed+capped, and a bad
// attachment is silently dropped rather than 400ing the whole turn.
interface ScopeBody {
  outerHtml?: string;
  hint?: string;
  /** CSS-selector breadcrumb from the iframe's section-select script. When it
   *  resolves, `seleccionDelLienzo` turns it into LINES of the file (fichero +
   *  desde–hasta + el texto), como la selección de líneas de Claude Code;
   *  if it does not, the hint travels alone. The model never sees an id. */
  path?: string;
}

interface AttachedImageBody {
  url?: string;
  alt?: string;
}

const SCOPE_OUTER_MAX = 50_000;
const ATTACHED_URL_MAX = 2_000;
const ATTACHED_ALT_MAX = 300;

/** The skills this turn loaded that the history didn't already record, for its row (spec local
 *  2026-10-26-len-skills: loaded skills as state). Nothing when there are none. */
function cargadasEnEsteTurno(cargadas: ReadonlySet<string> | undefined, conocidas: ReadonlySet<string>): { skillsLoaded?: string[] } {
  const nuevas = [...(cargadas ?? [])].filter((n) => !conocidas.has(n));
  return nuevas.length > 0 ? { skillsLoaded: nuevas } : {};
}

export const POST = paraLaApp(async (req: Request): Promise<Response> => {
  // F4 Task 7 — emergency kill-switch: OPENLEN_AGENT=0 refuses BEFORE any
  // auth/credit/stream work, in the SAME coded-SSE-error shape (F2-T10)
  // every other agent error uses — a 200 stream with a single `error`
  // event — so the panel's existing SSE reader picks it up without a
  // special-cased non-2xx path. The panel (chat-panel.tsx) intercepts
  // `code: "agent_off"` and silently re-sends the same turn through
  // classic ai-design instead of showing an error.
  if (process.env.OPENLEN_AGENT === "0") {
    const code: AgentErrorCode = "agent_off";
    const sse = `event: error\ndata: ${JSON.stringify({
      message: "El Agente está desactivado temporalmente.",
      code,
    })}\n\n`;
    return new Response(ENCODER.encode(sse), {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    });
  }

  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return errorJson(401, "unauthorized");

  const body = (await req.json().catch(() => null)) as CuerpoDelTurno | null;
  // Lo que el turno guarde (versiones de páginas y ficheros) lleva el nombre de
  // quien lo pidió: un miembro, si no fue el dueño (lib/projects/autor-del-cambio.ts).
  // Whether the phone app sent it (its key, not a session): a screen that may not draw visuals (spec local
  // 2026-11-22-visuales-de-verdad, §1).
  return conAutor(userId, () => correrTurno(userId, body, { url: req.url, signal: req.signal, appKey: Boolean(req.headers.get("authorization")), ip: getClientIp(req) }));
});

/** Lo que manda el cliente en el cuerpo de un turno. Todo entra de fuera y se sanea abajo. */
type CuerpoDelTurno = {
  projectId?: string;
  prompt?: string;
  page?: string;
  /** Id de la fila de la transcripción, elegido por el cliente. Ver abajo. */
  turnId?: string;
  history?: {
    role: "user" | "assistant";
    content: string;
    functionCalls?: unknown;
    functionResponses?: unknown;
  }[];
  // ⚰️ `historyTotal` y `dichoAntes` (la ventana y lo dicho antes de ella) se
  // fueron con A11: la charla entera sale de la base. Una pestaña vieja que aún
  // los mande no rompe nada: se ignoran.
  scope?: ScopeBody;
  /** THE CHAT'S «@» (spec local 2026-10-27): what the message mentions; validated by `parseMentions`. */
  mentions?: unknown;
  attachedImage?: AttachedImageBody;
  /** Crear es Len: hasta `MAX_PHOTOS_PER_MESSAGE` fotos en un mensaje. */
  attachedImages?: unknown;
  /** Los PDF del mensaje (26/10): `{ url, name, size }`, ficheros que Len lee con Read. */
  attachedFiles?: unknown;
  /** EL ESFUERZO DE ESTE TURNO, fijado por el cliente al ENVIAR. Ver
   *  `esfuerzoDelTurno` más abajo: se manda por turno, no se lee en vivo. */
  esfuerzo?: unknown;
  /** EL MODO DE ESTE TURNO: `"dynamis"`, `"mini"` o nada (Len). Viaja como el esfuerzo;
   *  se sanea con `modeOfTurn` (`lib/agent/dynamis.ts`). */
  mode?: unknown;
  /** La zona IANA del navegador (plans/len-resultados/diseno.md §7). Se
   *  sanea con `zonaValida`: entra de fuera. */
  zonaHoraria?: unknown;
  /** Pieza 3 de Len 2.5: el cliente SABE contestar las preguntas de
   *  `ask_user_question` dentro del turno (el chat). La voz y Len-Bench no lo
   *  mandan: para ellos la pregunta sigue cerrando el turno. */
  answersQuestions?: unknown;
  /** Pieza 7: el modo plan que el dueño veía al mandar (la ficha «Plan» del
   *  compositor). Sólo `true`/`false` cuentan; sin él, lo plegado. */
  plan?: unknown;
  /** Pieza 8: la puerta del dueño al encargo — `"create"` (la opción «Encargo»:
   *  el mensaje es el objetivo) o `"resume"` («Reanudar»). Otra cosa no cuenta. */
  goal?: unknown;
  /** UNA APP NACE (H10 de la spec local 2026-10-07-apps): `"app"` en el primer
   *  mensaje de un proyecto en blanco lo convierte en app antes del turno. Otra
   *  cosa no cuenta, y en un proyecto con algo dentro no hace nada. */
  naceComo?: unknown;
  /** EL MODO DISEÑO de una app: los cambios del panel (`lib/agent/design-request.ts`). */
  design?: unknown;
  /** El idioma de la interfaz, para el `lang` del cascarón de una app que nace. */
  idioma?: unknown;
  /** LOS VISUALES: si la persona lee en un teléfono (`mobile`) o no (`desktop`). */
  dispositivo?: unknown;
  /** The phone app that draws visuals says so (spec local 2026-11-22-visuales-de-verdad, §1); one that doesn't, and the voice
   *  call, don't. */
  drawsVisuals?: unknown;
  /** What each visual of the conversation shared with THIS message (spec local 2026-11-22-visuales-de-verdad, §2):
   *  `[{ widgetId, state }]`, data from code that may be showing a visitor's words — never part of `prompt`. See
   *  `cleanVisualStates` and `visualStatesReminder`. */
  visualStates?: unknown;
  /** THE PERSON'S OWN ASSISTANT (spec local 2026-11-06-asistente-propio): the turn runs as it, in its conversation. */
  assistantId?: unknown;
  /** Her file's first message (spec local 2026-11-19-agentes-para-todos, §6.4): claimed once (`claimOpening`). */
  opening?: unknown;
  /** THE CHAT the turn runs in (spec local 2026-11-28-varios-chats-como-claude-code): an `agentChats` id of the
   *  project (Len) or of the assistant. None (the installed phone, an old tab) → the chat a person wrote in last. */
  conversationId?: unknown;
  /** True when the user started from a lazy local "New chat" draft: creates a fresh `agentChats` row on this first turn. */
  newChat?: unknown;
  /** Len móvil is her app (spec local 2026-11-16-movil-es-tu-asistente, §5.3): the project on the owner's phone, with
   *  `assistantId` only. */
  viewingProjectId?: unknown;
  /** Optional browser-shared coordinates for `search_places` in this turn only (spec 2026-12-02, never stored in DB). */
  userLocation?: unknown;
};

/** The project on her owner's phone: hers (`served`); the owner's own she doesn't serve, by name; someone else's shared
 *  with the owner, nameless (final review, I4: she must know it isn't hers, never what it is called); one the owner
 *  can't see, nothing. */
async function projectOnThePhone(raw: unknown, served: readonly ServedProject[], personId: string, assistantId: string): Promise<ViewingProject | null> {
  if (typeof raw !== "string" || !raw || raw.length > 100) return null;
  const hers = served.find((p) => p.projectId === raw);
  if (hers) return { id: raw, title: hers.title?.trim() || raw, served: true };
  // One it STARTED (spec local 2026-11-21-agente-sigue-su-proyecto, final review finding 3): its to follow, not foreign —
  // checked live, as the turn's list holds only the most recent.
  const started = await startedTitleOf(assistantId, raw).catch(() => null);
  if (started !== null) return { id: raw, title: started, served: false, started: true };
  const acceso = await accesoAlProyecto(raw, personId).catch(() => null);
  if (!acceso) return null;
  if (acceso.rol !== "dueno") return { id: raw, title: "", served: false };
  const title = (await titlesOf([raw]).catch(() => new Map<string, string | null>())).get(raw)?.trim() || raw;
  return { id: raw, title, served: false };
}

/** La ronda de un encargo que abre el conductor (pieza 8). Nunca sale del cuerpo. */
type RondaDelEncargo = { goalId: string; revision: number; round: number; artifactMessageId?: string };

/**
 * EL TURNO, sin la puerta HTTP (pieza 8 de Len 2.5). Lo llama `POST` con el
 * usuario de la petición y lo llama el conductor del encargo para abrir la
 * ronda siguiente en el servidor, sin nadie delante: `opts.round` es lo único
 * que hace de un turno una ronda, y no sale del cuerpo. `req` es lo que el
 * turno usaba de la petición (su URL, para las fotos, y su señal).
 */
async function correrTurno(
  userId: string,
  body: CuerpoDelTurno | null,
  req: { url: string; signal: AbortSignal; appKey?: boolean; ip?: string },
  opts: { round?: RondaDelEncargo; hilo?: PedidoDelHilo; email?: EmailRequest; scheduled?: ScheduledRequest; telegram?: TelegramRequest } = {},
): Promise<Response> {
  const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
  // `let`: en una ronda del encargo (pieza 8) el mensaje del turno es el de
  // ronda de DeepSeek, que se compone abajo, con el encargo plegado.
  let prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  // Pieza 8: la puerta del dueño al encargo. Sólo los dos literales cuentan.
  const pedidoDelEncargo = body?.goal === "create" || body?.goal === "resume" ? body.goal : null;
  // EL ID DE LA FILA DE LA TRANSCRIPCIÓN, elegido por el cliente para que su
  // fila optimista y la que escribe el servidor sean la MISMA. Distinto del
  // `turnoId` de las correcciones, que lo sigue minteando el servidor porque es
  // una dirección y una elegible por el cliente sería falsificable.
  //
  // Se sanea, no se confía: el id es una PK, así que sólo se acepta la forma de
  // un uuid. Un cliente viejo no lo manda y la fila se escribe bajo el id del
  // turno — sigue existiendo, que es lo que importa.
  // EL PESTILLO POR TURNO, copiado de Claude Code. Allí el esfuerzo se FIJA al
  // enviar el mensaje, por mensaje, para que cambiar el mando a mitad de turno no reescriba
  // retroactivamente con qué esfuerzo corrió lo que ya se mandó. Aquí el pin es
  // que el nivel VIAJA EN EL CUERPO del turno en vez de releerse del perfil: el
  // valor que llega es el que el usuario veía cuando pulsó enviar.
  //
  // Se sanea contra `ESFUERZOS`, no se confía: entra de fuera y `esfuerzoEfectivo`
  // confía en el tipo de su parámetro. Basura -> `null` -> se sigue bajando por
  // las capas hasta la preferencia guardada, que es la degradación correcta.
  const esfuerzoCrudo = typeof body?.esfuerzo === "string" ? body.esfuerzo.trim().toLowerCase() : "";
  const esfuerzoDelTurno = ESFUERZOS.find((e) => e === esfuerzoCrudo) ?? null;
  // Pieza 3: sólo el literal `true` cuenta (entra de fuera).
  const answersQuestions = body?.answersQuestions === true;
  // Pieza 7: la elección del dueño, con el mismo pestillo (lo que veía al
  // mandar). Basura o ausente (voz, Len-Bench, un cliente viejo) = `null`: no
  // es «apagado», es «lo que ya estaba».
  const planElegido = typeof body?.plan === "boolean" ? body.plan : null;
  // LA HORA DEL USUARIO (plans/len-resultados/diseno.md §7). Se sanea: entra de
  // fuera. Basura -> null -> la zona guardada.
  const zonaDelCuerpo = zonaValida(body?.zonaHoraria);

  const turnIdRaw = typeof body?.turnId === "string" ? body.turnId.trim() : "";
  const turnIdDelCliente =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(turnIdRaw)
      ? turnIdRaw
      : null;
  const turnoId = randomUUID();
  const artifactMessageId = opts.round?.artifactMessageId ?? turnIdDelCliente ?? turnoId;
  if (!projectId) return errorJson(400, "projectId is required");
  // Hasta cuatro fotos entre las dos claves del chat. Las inválidas se descartan
  // y las de la carpeta del proyecto conservan su ruta.
  const attachedImages: ChatPhoto[] = [];
  for (const raw of [...(Array.isArray(body?.attachedImages) ? body.attachedImages : []), body?.attachedImage]) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as AttachedImageBody;
    const url = typeof r.url === "string" ? r.url.trim() : "";
    if (url.length === 0 || url.length > ATTACHED_URL_MAX) continue;
    const address = photoAddress(url, req.url);
    if (!address || attachedImages.some((f) => f.url === address)) continue;
    const alt = typeof r.alt === "string" ? r.alt.trim().slice(0, ATTACHED_ALT_MAX) : "";
    attachedImages.push(alt ? { url: address, alt } : { url: address });
    if (attachedImages.length === MAX_PHOTOS_PER_MESSAGE) break;
  }
  // El tope es el del mensaje ENTERO: lo que escribes sigue en 2.000 en la caja,
  // y los comentarios de líneas van dentro (la #8, `comentarios-de-lineas.ts`).
  // Reanudar un encargo y una ronda no traen mensaje: lo pone el de ronda.
  // Nor the server turn that carries the subagents' notices: Len reads them, nobody wrote anything.
  const sinMensajeDelDueno = pedidoDelEncargo === "resume" || opts.round !== undefined || opts.scheduled?.origin.kind === "subagents";
  const soloFotos = attachedImages.length > 0 && pedidoDelEncargo === null;
  if ((prompt.length === 0 && !sinMensajeDelDueno && !soloFotos) || prompt.length > MAX_PROMPT) return errorJson(400, `prompt must be 1–${MAX_PROMPT} chars`, "promptLength");
  // COMPARTIR EL PROYECTO (lib/projects/acceso.ts): un EDITOR también habla con
  // Len. Desde aquí `userId` es el DUEÑO —con él se lee y se escribe el proyecto
  // y él paga, como un canal en Claude Tag lo paga la organización— y `quien`,
  // la persona que pidió el turno. Lo que gasta un miembro cuenta contra el
  // tope del proyecto, y el turno no ve los datos de los visitantes. Las rondas
  // del encargo las abre el servidor para el dueño: no pasan por aquí.
  const quien = userId;
  const pideLenGratis = body?.mode === "free" && typeof body.assistantId !== "string";
  let miembro = false;
  if (!opts.round) {
    const acceso = await accesoAlProyecto(projectId, userId);
    if (!acceso) return errorJson(404, "project not found");
    if (!puede(acceso.rol, "editar")) return errorJson(403, "you can view this project but not edit it", "solo_lectura");
    if (acceso.rol !== "dueno") {
      miembro = true;
      userId = acceso.duenoId;
      // Un encargo corre rondas solo, sin nadie delante: eso lo decide el dueño.
      if (pedidoDelEncargo) return errorJson(403, "only the project owner can start or resume a goal", "solo_dueno");
      // The free Len spends the member's own allowance, never the owner's credits.
      if (!pideLenGratis && !(await cabeEnElTope(projectId, 1))) return errorJson(402, "the project's monthly limit for members is used up", "tope_de_miembros");
    }
  }
  // THE PERSON'S OWN ASSISTANT (spec local 2026-11-06-asistente-propio, §4.1): like Claude Code's `--agent <name>`, the
  // turn is Len's with the hidden `assistant` definition as its main thread — its own conversation, Len's prompt plus
  // its section, Len's tools minus what builds, a read-only session. Only from the person's own request, only theirs,
  // and only in the project it was born in (phase 1). A goal or a birth is Len's. Of the turns the server starts, only its
  // own scheduled task is the agent's (spec local 2026-11-19-agentes-para-todos, §6.4): the scheduler puts its id in the
  // body it makes; Len Watch, the subagents' notices, «Hazlo», a tool's creation and ask_len stay Len's.
  // And the turn LEN'S MESSAGE wakes (spec local 2026-11-21-len-y-el-agente-conversan, §2): the agent's, in its home and
  // conversation, put in the body by lib/assistants/messages/wake.ts — and with no person in it (`woken`, below).
  let asistente: AssistantRow | null = null;
  /** A message of Len's woke this turn: it runs as the agent it was for, never as Len. Its origin names the project. */
  const lenMessage = opts.scheduled && isLenMessageOrigin(opts.scheduled.origin) ? opts.scheduled.origin : null;
  const wokenByLen = lenMessage !== null;
  /** Paso 2b: a message from another chat session woke this turn. */
  const chatPeerOrigin = opts.scheduled && isChatPeerOrigin(opts.scheduled.origin) ? opts.scheduled.origin : null;
  const agentsTask = !opts.scheduled || opts.scheduled.origin.kind === "scheduled" || wokenByLen || chatPeerOrigin !== null;
  if (typeof body?.assistantId === "string" && body.assistantId && !opts.round && !opts.hilo && !opts.email && agentsTask) {
    if (!assistantsEnabled()) return errorJson(404, "assistants are off", "assistants_off");
    const encontrado = await assistantById(body.assistantId.slice(0, 100)).catch(() => null);
    if (!encontrado || encontrado.personId !== quien || encontrado.homeProjectId !== projectId) return errorJson(404, "assistant not found", "not_found");
    if (pedidoDelEncargo || body.naceComo !== undefined) return errorJson(400, "a goal or a birth is Len's, not the assistant's", "not_for_assistant");
    asistente = encontrado;
  }
  // What is written on Telegram is for the assistant, never for Len.
  if (opts.telegram && !asistente) return errorJson(404, "assistant not found", "not_found");
  // Without its agent (no id in the body), Len's message has no one to wake: it would be Len answering himself in the
  // agent's home. Refused like a deleted agent's turn, so its messages go back to waiting.
  if (wokenByLen && !asistente) return errorJson(404, "assistant not found", "not_found");
  /** A message woke this turn — Len's to the agent, or an agent's to Len (`message: true`): no person spoke in it, and
   *  what it read lives only in its transcript, so its row stays even when it says nothing (ruling R4-1). */
  const wokenByMessage =
    wokenByLen ||
    chatPeerOrigin !== null ||
    (opts.scheduled !== undefined && isAssistantRequestOrigin(opts.scheduled.origin) && opts.scheduled.origin.message === true);
  /** LEN's turn an agent's message woke with none of the owner's words in what it claimed (wake.ts leaves
   *  `withOwnerWords` off the origin): it runs as the owner with no owner in it, so what needs their words is refused
   *  when it runs (lib/assistants/messages/woken.ts; final review I2). */
  const wokenByAgent =
    wokenByMessage && !wokenByLen && opts.scheduled !== undefined && isAssistantRequestOrigin(opts.scheduled.origin) && opts.scheduled.origin.withOwnerWords !== true;
  /** Its agent file (spec local 2026-11-19-agentes-para-todos, §6.4): its instructions, its skills. A file that is gone
   *  or broken leaves the plain assistant — the turn still runs. */
  const agenteDelAsistente = asistente?.agentType
    ? await loadAgentOf(asistente.personId, asistente.agentType).catch(() => null)
    : null;
  if (asistente?.agentType && !agenteDelAsistente) warnBrokenAgentFile(asistente.id, asistente.agentType);
  /** The projects she serves, her home first (phase 4): what each published, and where ask_len may go — fail-soft. */
  const proyectosDelAsistente: ServedProject[] = asistente ? await projectsOfAssistant(asistente.id).catch(() => []) : [];
  /** The projects it STARTED with ask_len's new_project (spec local 2026-11-21-agente-sigue-su-proyecto): what
   *  ~/.assistant/STARTED.md lists and ask_len may follow — fail-soft: null when they can't be read, and the turn goes
   *  on with what the agent saw before (ask_len checks an id it names live). */
  const proyectosEmpezados: StartedProject[] | null = asistente ? await startedProjectsOf(asistente.id).catch(() => null) : [];
  /** The project on her owner's phone (spec local 2026-11-16-movil-es-tu-asistente, §5.3) — fail-soft. */
  const proyectoEnElTelefono: ViewingProject | null = asistente ? await projectOnThePhone(body?.viewingProjectId, proyectosDelAsistente, quien, asistente.id).catch(() => null) : null;
  /** How its ask_len requests ended (lib/assistants/notices.ts), heard with this request — fail-soft. */
  const avisosDelAsistente: ReadyNotice[] = asistente ? await readyAssistantNotices(asistente.id, new Date()).catch(() => []) : [];
  /** LEN'S SIDE of the messages (spec local 2026-11-21-len-y-el-agente-conversan, §1 and decision 11): the agents of the
   *  project's OWNER (`userId` from here on) related to it — the one whose request or message started this turn, the one
   *  serving it, the ones that started it —, whom Len may write to with `message_agent`. Read while the project loads,
   *  awaited where the tools are declared. Fail-soft: none when they can't be read, and with agents off none at all, so
   *  his turn is as before. Never for an agent's own turn: it has `message_len`.
   *  🔴 Never in a MEMBER's turn (ruling R5-1), as `create_assistant` isn't offered to one: the owner's agent runs as the
   *  owner — their visitors' messages, results, its memory — and answers in the project's shared chat, so writing to it
   *  would be a member reading through Len what this route keeps from members (`resultados: undefined`). No tool, no
   *  line, no session field; and what waited for Len waits for the owner's own turn (below). */
  const originAgentId = opts.scheduled && isAssistantRequestOrigin(opts.scheduled.origin) ? opts.scheduled.origin.assistantId : null;
  const relatedAgentsRead: Promise<RelatedAgent[]> =
    !asistente && !miembro && assistantsEnabled()
      ? relatedAgentsOf(projectId, userId, originAgentId).catch((err: unknown) => {
          console.warn("[agent-messages] the project's agents couldn't be read; Len's turn goes on without them", err);
          return [];
        })
      : Promise.resolve([]);
  // HILOS EN EL CÓDIGO: un `@Len` desde un hilo lo lanza el SERVIDOR
  // (lib/agent/turnos-desde-el-servidor.ts), nunca el cuerpo de una petición.
  // Al cerrar, Len contesta en el hilo; el contexto del hilo va sólo al modelo.
  const hiloDelTurno = opts.hilo && (await hiloDelProyecto(projectId, opts.hilo.hiloId).catch(() => null)) ? opts.hilo : null;
  // LEN POR CORREO (lib/len-email): lo lanza el servidor, igual que un hilo;
  // al cerrar, lo que Len dijo se le manda por correo a quien escribió.
  const correoDelTurno = opts.email ?? null;
  // A scheduled task's run (spec local 2026-10-29-tareas-programadas, §7.5).
  const programadaDelTurno = opts.scheduled ?? null;
  // Whose chat the row lives in: a Len Watch worktree's turn acts on the copy and writes in its parent's chat (spec
  // local 2026-10-30-len-watch, §5.5). Its history is still the copy's, empty: it starts fresh, like a new session.
  const proyectoDelChat = programadaDelTurno?.chatProjectId ?? projectId;
  // THE CHAT this turn runs in (spec local 2026-11-28-varios-chats-como-claude-code), like a Claude Code session id:
  // the one the body names if it is this owner's — Len's of the chat's project, or the assistant's —, else 404; none
  // named → the chat a person wrote in last (or a new one). Every read and write of the conversation below uses it.
  const chatPedido = typeof body?.conversationId === "string" && body.conversationId ? body.conversationId.slice(0, 100) : undefined;
  const duenoDelChat = { projectId: proyectoDelChat, assistantId: asistente?.id ?? null };
  // A turn the SERVER started whose chat was deleted while it waited (Review Focus 3): the fallback chat, never a
  // failed task. A person naming a chat that isn't theirs still gets 404.
  // Explicit `newChat: true` from a lazy local draft creates a fresh session on the first message.
  const lanzadoPorElServidor = Boolean(programadaDelTurno || opts.hilo || opts.email || opts.telegram || opts.round);
  const pedirChatNuevo = body?.newChat === true && !chatPedido && !lanzadoPorElServidor;
  const chatDelTurno = pedirChatNuevo
    ? await createChat(duenoDelChat, { createdBy: quien, byPerson: true }).catch(() => null)
    : (await resolveChat(duenoDelChat, chatPedido, quien).catch(() => null)) ??
      (lanzadoPorElServidor && chatPedido ? await resolveChat(duenoDelChat, undefined, quien).catch(() => null) : null);
  if (!chatDelTurno) return errorJson(404, "chat not found", "chat_not_found");
  const charlaDelTurno = chatDelTurno.id;
  /** CHILD CHATS (spec local 2026-12-24-chats-hijos, §5.3): another chat opened this one. */
  const isChildChat = Boolean(chatDelTurno.parentChatId);
  const idiomaDelTurno = typeof body?.idioma === "string" ? body.idioma.slice(0, 10) : null;
  /** The files its tools changed, for the chat that opened this one. */
  const ficherosDelHijo = new Set<string>();
  /** Nobody's own words started this turn: another chat did — in a child, even if its message carried them — or, in a
   *  child no person has written in yet, its own subagents. */
  const wokenByPeer =
    chatPeerOrigin !== null
      ? isChildChat || chatPeerOrigin.withOwnerWords !== true
      : isChildChat && !chatDelTurno.lastPersonAt && opts.scheduled?.origin.kind === "subagents";
  /** Where this chat's subagents' notices wait: never another chat's (spec local 2026-11-28-varios-chats-como-claude-code). */
  const noticeKey = `${projectId}:${charlaDelTurno}`;
  /** A person typed this turn (not the server: a task, a thread, an email, a round): the chat becomes theirs. */
  const loEscribioUnaPersona = !programadaDelTurno && !opts.hilo && !opts.email && !opts.round;
  /** Another chat of this page is working right now (Claude Code's «another write-capable agent is already running in
   *  this same working directory»): they run at once, and the guard of Edit keeps them from overwriting each other. */
  const otroChatTrabajando = otherLiveChatOfProject(projectId, charlaDelTurno);
  // F4 Task 1 — multi-page base: page slug, validated CLONED from
  // app/api/templates/ai-design/route.ts (read that file first if editing
  // this block). Absent/empty ⇒ home; a non-empty slug MUST already exist in
  // data.pages or the turn 404s rather than silently falling back to home.
  const pageSlugRaw = typeof body?.page === "string" ? body.page.trim() : "";
  // La página se resuelve ANTES de construir cualquier catálogo. Así un
  // slug inválido no se convierte en Home ni siquiera durante el saneamiento
  // del historial, y las declaraciones se construyen una sola vez con la
  // misma capacidad que recibirán prompt y sesión.
  // `observarPagina` se enchufa AQUÍ y no dentro de `realDeps()` a propósito:
  // vive en verify.ts, que arrastra el render de Chromium, y `lib/agent/tools`
  // lo importan muchas pruebas que no quieren ese grafo detrás.
  // 🔴 UN NAVEGADOR PARA TODO EL TURNO.
  //
  // MEDIDO el 2026-09-03 sobre una plantilla real de 59,6 KB: abrir Chromium y
  // medir cuesta 4,80 s; medir con el navegador YA abierto, 2,16 s. El arranque
  // son ~2,6 s y se pagaba ENTERO en cada mirada — las dos verificaciones del
  // turno y cada `view_page` que pida el modelo. En una página de 8,8 KB la
  // medición baja a 1,63 s, así que el arranque llega a ser MÁS caro que el
  // trabajo.
  //
  // El pool existía desde antes (`createVisualQualityRendererPool`) y sólo lo
  // usaba la hoja de contactos de plantillas. Aquí se comparte uno POR REQUEST y
  // se cierra en el `finally` del turno.
  //
  // POR QUÉ POR REQUEST Y NO POR PROCESO. Un Chromium residente ahorraría
  // también el primer arranque, pero la caja es una CX22 que además lleva
  // Postgres: dejar un navegador vivo entre turnos es una decisión de
  // infraestructura con su propia medición, y ésta no lo es.
  //
  // Perezoso a propósito: un turno que no mira nada —la mayoría de los de
  // charla— no abre ningún navegador. Y una sola promesa, no una por llamada,
  // para que dos miradas en paralelo no arranquen dos.
  let poolDelTurno: Promise<VisualQualityRendererPool | null> | null = null;
  // 🔴 Y UNA MEDIDA POR DOCUMENTO, NO POR LLAMADOR.
  //
  // Un turno que edita renderizaba DOS VECES el mismo documento: la medición
  // que vuelve al modelo tras editar (`medirParaElModelo`) y la de los ojos al
  // cerrar. +2,16 s en caliente, por nada. (⚰️ Esas dos se retiraron el
  // 2026-10-06, plans/crear-es-len; el memo lo comparten hoy las miradas que
  // pide Len, `view_page` y `use_page`.)
  //
  // ⚰️ Esto se dejó sin memoizar el 2026-09-05 con un motivo escrito —«miden
  // documentos distintos: los ojos inyectan el script y las fotos por su
  // cuenta, así que una caché por hash no acertaría nunca»— y ese motivo
  // CADUCÓ sin que nadie lo mirara:
  //
  //   · el injerto del script es un no-op desde `933acc9d`: el `<script>` vive
  //     dentro de `data.html`, `scriptDelDocumento` lo saca de ESE documento y
  //     `injectModelRuntime` devuelve el html intacto cuando ya está
  //     (`html.includes(code)` — ver su comentario, y el bug que lo obligó);
  //   · las fotos las inyectan LAS DOS con la misma `inlineOwnAssets`, sobre el
  //     mismo gemelo (`loop.ts` pasa `{...lastMutation}` a las dos), y esa
  //     función devuelve el html tal cual cuando no hay subidas propias, que es
  //     el caso normal en producción.
  //
  // La mecánica y sus guardas viven en `lib/ai/medir-una-vez.ts`: la clave es
  // el documento ENTERO, no un hash, así que es imposible que devuelva la
  // medida de otra página — que era justo el miedo que dejó esto sin hacer.
  //
  // LA CARPETA (pieza 9 de Len 2.5, carril B): `opts.carpeta` son los ficheros
  // que la página pide (`/js/app.js`), y entran en la clave del memo. Sin
  // carpeta, el navegador recibe el documento solo, como siempre.
  const medirDocumento = async (
    html: string,
    _internals?: Record<string, never>,
    opts?: VisualQualityRenderOptions,
  ): Promise<VisualQualityViewports | null> => {
    poolDelTurno ??= createVisualQualityRendererPool(1).catch((e: unknown) => {
      // FAIL-SOFT. Si el navegador no arranca, los ojos NO se quedan ciegos: se
      // mide como se medía antes, uno por llamada. Que falle por su motivo, no
      // por el pool.
      console.warn(
        `[agent] el navegador del turno no arrancó, se mide como antes: ${e instanceof Error ? e.message : String(e)}`,
      );
      return null;
    });
    const pool = await poolDelTurno;
    if (opts?.carpeta) return pool ? pool.render(html, opts) : renderVisualQualityViewports(html, {}, opts);
    return pool ? pool.render(html) : renderVisualQualityViewports(html);
  };
  const medidaDelTurno = medirUnaVezPorDocumento(medirDocumento);
  const medirDelTurno = medidaDelTurno.medir;
  const cerrarNavegadorDelTurno = async () => {
    const reusos = medidaDelTurno.reusos();
    if (reusos > 0) {
      // DECIRLO, no suponerlo. Un ahorro invisible es indistinguible de un
      // ahorro que no ocurre — ver el memoria de las features silenciosamente
      // apagadas.
      // eslint-disable-next-line no-console
      console.info(`[agent] ${reusos} render(s) ahorrado(s) por documento ya medido`);
    }
    medidaDelTurno.olvidar();
    const pendiente = poolDelTurno;
    poolDelTurno = null;
    const pool = await pendiente?.catch(() => null);
    await pool?.close().catch(() => {});
  };

  // N42 · LO QUE LAS HERRAMIENTAS COBRAN APARTE DEL MODELO (centicréditos):
  // buscar en la web, editar una imagen. Se cobra al momento, como siempre; aquí
  // además se cuenta, porque el cierre del turno tiene que decir lo que de
  // verdad se cobró — un turno con búsquedas decía «1,46 créditos» y costó 5,96.
  let chargedByTools = 0;
  // THE FREE LEN (lib/agent/free-len/): the turn, once its limits let it start. Everything it spends goes to it, and
  // nothing of it to anybody's credits.
  let freeTurn: FreeTurn | null = null;
  // EL LIBRO DE GASTO: la fila de cada cargo de herramienta apunta al turno. El
  // id del turno se fija más abajo (`filaId`); hasta entonces vale el del cliente.
  let ledgerRefId: string | null = turnIdDelCliente;
  const artifactKinds = artifactsEnabled() ? availableArtifactKinds() : [];
  const artifactAgent = artifactsEnabled() ? createArtifactAgent(getArtifactRuntime(), {
    actorId: quien, ownerId: userId, projectId, requestId: "", role: miembro ? "editor" : "dueno",
  }, () => artifactMessageId, pideLenGratis ? artifactKinds.filter((k) => k !== "image" && k !== "audio") : artifactKinds) : undefined;
  const deps = {
    ...realDeps(async (uid, centicreditos, use) => {
      if (pideLenGratis) {
        await freeTurn?.charge(centicreditos, { surface: "agent_tool", outcome: "ok", projectId, refId: ledgerRefId, listCenticredits: centicreditos, uses: [use] });
        return;
      }
      await chargeCredits(uid, centicreditos, {
        surface: "agent_tool",
        outcome: "ok",
        projectId,
        actorId: miembro ? quien : null,
        refId: ledgerRefId,
        listCenticredits: centicreditos,
        uses: [use],
      });
      chargedByTools += centicreditos;
      if (miembro) await sumarGasto(projectId, quien, centicreditos);
    }, { cheapSearch: pideLenGratis }),
    // Images with AI aren't in the free Len: one is worth almost two of its windows.
    ...(pideLenGratis ? { editImage: async () => ({ error: FREE_NO_IMAGES, status: 402, body: { error: "free_len" } }) } : {}),
    ...(artifactAgent ? { artifactAgent, artifacts: artifactAgent.workspace } : {}),
    // Un miembro no ve `/.openlen/resultados` ni `/.openlen/bandeja`, ni las
    // herramientas de resultados: son datos de los visitantes, del dueño.
    ...(miembro ? { resultados: undefined } : {}),
    // `view_page` mide por el mismo navegador que los ojos: es la herramienta
    // que más veces lo abre en un turno.
    observarPagina: (input: Parameters<typeof observarPagina>[0]) =>
      observarPagina(input, { medir: medirDelTurno }),
    // `use_page` (H9) abre SU navegador por visita y no el del turno: cada
    // visita tiene que empezar limpia (sin lo guardado por la anterior) y lleva
    // su propio preludio.
    usarPagina,
    // Un PDF adjunto (26/10): sus bytes, y sus páginas dibujadas en los ojos.
    // A video or 3D model is never read via `Read` (neither is in `attachments`); the guard keeps it that way.
    readAttachment: (file: AttachedFile) =>
      isVideoFile(file) || isModelFile(file) ? Promise.resolve(null) : readAttachmentBytes(file.url, { origen: req.url, kind: kindOf(file) as AttachedKind }),
    pdfPages: renderPdfPages,
  };
  // Stripe (spec local 2026-10-21-stripe-integration): live mode is the owner's payments and
  // customers, which a member doesn't see (lib/projects/acceso.ts); test mode works the same.
  if (miembro && deps.stripeCli) {
    const stripeCli = deps.stripeCli;
    deps.stripeCli = (projectId, args, o) => stripeCli(projectId, args, { ...o, readLive: false });
  }
  // UNA APP NACE (H10): crear es el primer mensaje a Len en un proyecto en
  // blanco, y si ese mensaje pide una app, el proyecto recibe aquí el esqueleto
  // (`lib/projects/nacer-como-app.ts`) — antes de leerlo, para que el turno
  // entero sea ya de app. Sólo toca un proyecto en blanco, en una sentencia; si
  // no lo está, no pasa nada y el turno sigue con lo que hay. Va antes de la
  // puerta de créditos a propósito: el dueño eligió app, y sin créditos se
  // queda con el esqueleto, que arranca, en vez de con una página en blanco.
  if (body?.naceComo === "app" && !opts.round && !unifiedProjectEnabled()) {
    await nacerComoApp({
      projectId,
      userId,
      titulo: "App",
      ...(typeof body.idioma === "string" ? { idioma: body.idioma } : {}),
    }).catch((err: unknown) => {
      // eslint-disable-next-line no-console
      console.warn("[agent] la app no pudo nacer; el turno sigue con el proyecto como está", err);
    });
  }
  // A TOOL IS BORN the same way (spec local 2026-11-04-herramientas-hechas-por-len, §4.9): the «Herramienta» card's
  // first message makes the blank project a tool before Len reads it. Tools are for paid plans only (§4.13): on
  // Free nothing is written and no turn starts.
  if (body?.naceComo === "tool" && !opts.round && toolsEnabled()) {
    const born = await bornAsTool({
      projectId,
      userId,
      title: "Herramienta",
      locale: typeof body.idioma === "string" ? body.idioma : "en",
    }).catch((err: unknown) => {
      // eslint-disable-next-line no-console
      console.warn("[agent] the tool couldn't be born; the turn goes on with the project as it is", err);
      return "not_blank" as const;
    });
    if (born === "plan_required") return errorJson(402, "plan_required");
  }
  // A GAME IS BORN the same way (spec local 2026-11-05-modo-juego-design, §8.1): the «Juego» card's first message
  // makes the blank project a game before Len reads it. Open to every plan, like apps (§11).
  if (body?.naceComo === "game" && !opts.round && gamesEnabled()) {
    await bornAsGame({
      projectId,
      userId,
      title: "Juego",
      locale: typeof body.idioma === "string" ? body.idioma : "en",
    }).catch((err: unknown) => {
      // eslint-disable-next-line no-console
      console.warn("[agent] the game couldn't be born; the turn goes on with the project as it is", err);
    });
  }
  // A THEME IS BORN the same way (spec local 2026-11-27-temas-del-workspace, §4.1): «Nuevo tema» (Herramientas → Temas)
  // sends its first message with `naceComo: "theme"`, and the blank project gets the theme skeleton before Len reads it:
  // no app, no /src, a manifest, two scenes and a preview page. Open to every plan, like a game.
  if (body?.naceComo === "theme" && !opts.round && themesEnabled()) {
    await bornAsTheme({
      projectId,
      userId,
      title: "My theme",
      locale: typeof body.idioma === "string" ? body.idioma : "en",
    }).catch((err: unknown) => {
      // eslint-disable-next-line no-console
      console.warn("[agent] the theme couldn't be born; the turn goes on with the project as it is", err);
    });
  }
  const project = await deps.loadProject(projectId, userId);
  if (!project) return errorJson(404, "project not found");
  const pageSlug =
    pageSlugRaw && project.data?.pages?.[pageSlugRaw] ? pageSlugRaw : null;
  if (pageSlugRaw && !pageSlug) return errorJson(404, "page not found");
  // ⚰️ Aquí se armaba `vistaDelTurno` (`vistaParaMedir`), el contexto con el que
  // se horneaba lo que medían `medirParaElModelo` y los ojos al cerrar.
  // Retirados el 2026-10-06 (plans/crear-es-len).
  // UNA APP WEB (F3 de la spec local 2026-10-07-apps): su prompt, su manual y
  // sus herramientas son los suyos (`lib/agent/modo-app.ts`). Se decide UNA vez
  // por turno, con la fila del principio, como todo lo demás que lee el prompt.
  const appDelTurno = project.data?.app ?? null;
  const buildDelTurno = project.data?.build ?? null;
  // A TOOL (spec local 2026-11-04-herramientas-hechas-por-len, §4.8): an app with the tool posture on top.
  const toolDelTurno = appDelTurno && project.data?.tool && toolsEnabled() ? true : false;
  // A GAME (spec local 2026-11-05-modo-juego-design, §8.4): an app with the game posture. Off, it is the app it is.
  const gameDelTurno = appDelTurno && project.data?.game && gamesEnabled() && !toolDelTurno ? true : false;
  // A THEME (spec local 2026-11-27-temas-del-workspace, §4.5): no app — the theme posture, its skill, and a `publish` that
  // installs. Off, it is the page it looks like.
  const themeDelTurno = !appDelTurno && project.data?.theme && themesEnabled() ? true : false;
  /** The person's space (spec local 2026-11-19-agentes-para-todos, §6.2): decided once, like a tool or a game. */
  const espacioDelTurno = isSpaceData(project.data);
  // EL MODO DISEÑO (spec local 2026-10-11): sólo en una app. Las líneas se
  // leen de la carpeta, y un elemento inválido se descarta sin tumbar el turno.
  const ficherosDelDiseno =
    appDelTurno && body?.design ? ((await deps.projectFiles?.(projectId).catch(() => null)) ?? null) : null;
  const disenoDelTurno = ficherosDelDiseno ? parseDesignRequest(body?.design, ficherosDelDiseno) : null;
  const bloqueDeDiseno = disenoDelTurno && ficherosDelDiseno ? designBlock(disenoDelTurno, ficherosDelDiseno) : "";
  // Todas cargadas: las diferidas y ToolSearch (H2) se retiraron en Len 2.1.
  // EDGE FUNCTIONS (fase 2): sin motor no hay dónde guardar un secreto.
  // LA TERMINAL REAL: lo que bash y el manual dicen de la terminal sigue a la caja del dueño (en un
  // despliegue por fases, quien no está en la lista tiene la de siempre: terminalForTurn).
  // THE OWNER'S PLAN, read once here: Len Odyssey is for Max/Ultra (Jesús, 25/11), and a Free owner's box also fits
  // the Free plan's own daily cap (18/12/2026; every plan gets the box since then). A failed read falls back to Free.
  const ownerPlan = await getUserPlan(userId).catch(() => "free" as const);
  const ownerPaid = ownerPlan !== "free";
  // The person's own assistants always answer with Len Spark (29/12): whatever the body asks, on the web, on the phone and
  // in the turns the server starts.
  // The free Len thinks, compacts and is served as Len Spark; asked for, it never becomes a Len that charges.
  const mode: AgentMode = pideLenGratis ? "mini" : modeOfTurn(asistente ? "mini" : body?.mode, process.env, { plan: ownerPlan, userId });
  const realTerminal = realTerminalFor(userId, process.env);
  // GITHUB (spec local 2026-10-28-ficheros-al-nivel-de-claude-code, §8): with a remote, bash carries Claude Code's push
  // and pull request protocol; without one it stays byte for byte as before.
  const gitRemote = gitEnabled() && deps.gitHasRemote ? await deps.gitHasRemote(projectId).catch(() => false) : false;
  // Not for the person's own assistant in phase 1: a child's notice wakes Len in the project chat (lib/assistants/agent.ts).
  const subagentsOn = subagentsEnabled(process.env) && proyectoDelChat === projectId && !asistente;
  // THE AGENTS ON THE PERSON'S COMPUTER (spec local 2026-12-22-equipo-de-len-desktop-design): the ones Len Desktop sent with
  // the owner's message, or the launching turn's when this one tells their results. null → the turn is as always.
  const teamDelTurno = teamOfTurn({
    body, userId: quien, rowId: turnIdDelCliente ?? turnoId, env: process.env, isMember: miembro, assistant: Boolean(asistente),
    ownChat: proyectoDelChat === projectId, subagentsOn, byPerson: !lanzadoPorElServidor,
    ...(opts.scheduled?.origin.kind === "subagents" && opts.scheduled.team ? { fromServer: opts.scheduled.team } : {}),
  });
  /** Len read strangers' words in this turn: it isn't in the saved conversation yet. */
  let readStrangers = false;
  const loadAgentTypes = async () => {
    const [projectTypes, personalTypes] = subagentsOn ? await Promise.all([
      conPlazo(async () => (await deps.agentStore?.list("project", projectId)) ?? [], MEMORIA_TIMEOUT_MS, []).catch(() => []),
      conPlazo(async () => (await deps.agentStore?.list("personal", quien)) ?? [], MEMORIA_TIMEOUT_MS, []).catch(() => []),
    ]) : [[], []];
    return resolveAgentTypes({ project: projectTypes, personal: personalTypes, device: localAgentTypes(teamDelTurno) });
  };
  let agentTypes = await loadAgentTypes();
  // «CREAR» CARDS (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): `tool-suggestions` and Len's
  // `propose_action` for whoever speaks, with «Sugerencias de herramientas» on, a paid plan, outside a tool project.
  const ofrecerSugerencias = await suggestionsOfferedTo(quien, toolDelTurno).catch(() => false);
  // AN INSTALLED TOOL'S OPERATIONS (spec local 2026-11-04-herramientas-hechas-por-len, §4.7): the speaker's, as
  // `mcp__<server>__<operation>`, LAST and sorted — the same installations give the same bytes, so only installing moves
  // the cache prefix. None with the functions off, on a free plan, or when the lookup fails (the turn goes on).
  // LEN'S MCP CONNECTORS (spec local 2026-11-06-conectores-mcp, §5.4–5.6): the SPEAKER's ~/.len/mcp.json servers, from
  // the lists their last mount stored — a turn never waits on a server. Their names are taken in the namespace the
  // operations share; servers whose list is missing, changed or old are mounted outside this turn.
  // PRIVATE BY DEFAULT (spec local 2026-11-24-servidor-de-google-calendar, §5.6): in a project with members everyone reads
  // its chat, so nobody's personal connectors are declared there — the owner's or a member's —; the owner's own assistant,
  // whose chat only its owner sees, keeps them. Asked only when there is something to hide, and a failed question counts
  // as shared: never the other way round.
  let conexionesDelTurno: import("@/lib/mcp-connectors/turn").TurnConnections | null = null;
  const conectores = connectorsEnabled()
    ? await (async () => {
        const [{ connectorsForTurn, privateInSharedProject }, { realTurnDeps }] = await Promise.all([import("@/lib/mcp-connectors/turn"), import("@/lib/mcp-connectors/real")]);
        const deLaPersona = await connectorsForTurn(quien, realTurnDeps());
        const algoQueOcultar = deLaPersona.serverNames.length > 0 || (deLaPersona.directory?.length ?? 0) > 0;
        const compartidoParaConectores = !asistente && algoQueOcultar && (await proyectoCompartido(projectId).catch(() => true));
        return compartidoParaConectores ? privateInSharedProject(deLaPersona) : deLaPersona;
      })().catch((err: unknown) => {
        console.warn("[mcp-connectors] the speaker's connectors couldn't be read:", err);
        return null;
      })
    : null;
  if (conectores && conectores.declarations.length > 0) {
    const [{ TurnConnections }, { realCallDeps }] = await Promise.all([import("@/lib/mcp-connectors/turn"), import("@/lib/mcp-connectors/real")]);
    const attended = !opts.round && !opts.hilo && !opts.email && !opts.scheduled;
    const conexiones = new TurnConnections(quien, conectores, realCallDeps(), { attended });
    conexionesDelTurno = conexiones;
    deps.connectors = { routes: conexiones.routes, call: (name, args) => conexiones.call(name, args, deps.turnSignal), resource: (name, args) => conexiones.resource(name, args, deps.turnSignal) };
  }
  if (conectores && conectores.toMount.length > 0) {
    void import("@/lib/mcp-connectors/real").then(({ mountInBackground }) => mountInBackground(quien, conectores.toMount)).catch(() => {});
  }
  const operaciones = functionsEnabled() && toolsEnabled()
    ? await (async () => {
        const { operationsFor, realOperationsDeps } = await import("@/lib/tools/mcp/operations");
        return operationsFor(quien, await realOperationsDeps(), new Set(conectores?.serverNames ?? []));
      })().catch((err: unknown) => {
        console.warn("[tools] the speaker's operations couldn't be read:", err);
        return null;
      })
    : null;
  if (operaciones && operaciones.routes.size > 0) {
    deps.toolOperations = {
      async call(name, args) {
        const route = operaciones.routes.get(name);
        if (!route) return { response: { isError: true, content: [{ type: "text", text: `${name} isn't an operation of a tool installed for you.` }] } };
        const [{ callOperation, realOperationsDeps }, { personEmail }] = await Promise.all([import("@/lib/tools/mcp/operations"), import("@/lib/tools/store")]);
        return callOperation(quien, await personEmail(quien), route, args, await realOperationsDeps());
      },
    };
  }
  const relatedAgents = await relatedAgentsRead;
  const conPostura = (d: Record<string, unknown>[]) => {
    const conLaDeHerramienta = toolDelTurno
      ? declarationsOfTool(d)
      : themeDelTurno
        ? declarationsOfTheme(d)
        : espacioDelTurno && !asistente
          ? declarationsOfSpace(d)
          : d;
    const conLaTarjeta = ofrecerSugerencias ? [...conLaDeHerramienta, { ...DECLARACION_PROPOSE_ACTION }] : conLaDeHerramienta;
    // One `mcp__` namespace, sorted together: the operations' and the connectors' tools; then DeepSeek's resource tools.
    const mcp = mergeMcpDeclarations(operaciones?.declarations ?? [], conectores?.declarations ?? []);
    const conMcp = mcp.length > 0 ? [...conLaTarjeta, ...mcp] : conLaTarjeta;
    // Only the owner creates the project's assistant (POST /api/assistants, 403 solo_dueno) and only the owner has artifacts
    // (spec local 2026-11-22-artifacts-de-len, §1: «Sólo el dueño»): a member's turn isn't offered those tools or the
    // optional `artifact` parameter on view_page/use_page at all, as Claude Code leaves a denied tool out of the list.
    const todas = miembro ? stripArtifactEyes(conMcp.filter((d) => !ONLY_THE_OWNERS.has(String(d.name)))) : conMcp;
    // The person's own assistant inherits them all, minus what builds (lib/assistants/agent.ts), plus `ask_len` LAST:
    // what builds it passes to Len. Then `message_len` (spec local 2026-11-21-len-y-el-agente-conversan): every agent
    // turn may write to Len — the same list whether a person or Len's message started it, so the cached prefix holds;
    // what a woken turn may not do is refused when it runs (lib/assistants/messages/woken.ts). Its artifacts' tools are
    // Len's, inherited with the rest (spec local 2026-11-22-artifacts-de-len, §1): nothing is appended for agents only.
    if (asistente) {
      return [...assistantTools(todas), { ...ASK_LEN_DECLARATION }, { ...MESSAGE_LEN_DECLARATION }, { ...LIST_CHATS_DECLARATION }, { ...MESSAGE_CHAT_DECLARATION }];
    }
    // Cross-session sibling chat tools (Paso 2b): fixed declarations at the tail so cached prefixes stay stable.
    // `start_chat` by the account, never by the turn (what a turn can't do is refused when it runs).
    const conPeer = [
      ...todas, { ...LIST_CHATS_DECLARATION }, { ...MESSAGE_CHAT_DECLARATION },
      ...(childChatsEnabled() ? [startChatDeclaration({ spark: sparkSubagents })] : []),
    ];
    // And Len's `message_agent`, LAST — after the operations and the connectors — and only in a project with agents
    // related to it (never in a member's turn: none are read for one): in one with none, his declarations are byte for
    // byte as before.
    return relatedAgents.length > 0 ? [...conPeer, { ...MESSAGE_AGENT_DECLARATION }] : conPeer;
  };
  // The custom agent types are never in the declarations (as in Claude Code): creating or
  // deleting one mid-turn reaches Len as an appended message (`agentListing` of the loop), and the tools stay byte for
  // byte — on 24/11 a `Write ~/.len/agents/language-teacher.md` rebuilt them here and the next call was a cache break.
  // By the account that has Len Spark (as `modeOfTurn`), never by the turn's mode: its prefix doesn't move with it.
  const sparkSubagents = sparkSubagentsAvailable({ userId }, process.env);
  const toolsOfMode = (m: AgentMode) =>
    conPostura(buildFunctionDeclarations(process.env, { functionSecrets: functionsEnabled(), artifactKinds, realTerminal, gitRemote, sparkSubagents }, m, appDelTurno));
  const tools = toolsOfMode(mode);
  /** Claude Code's gate on its delta: only where the tool that takes the types is offered. */
  const listsAgentTypes = subagentsOn && tools.some((d) => d.name === SUBAGENT_TOOL);
  let typesRefresh = Promise.resolve();
  const refreshAgentTypes = (): Promise<void> => {
    if (!subagentsOn) return Promise.resolve();
    // Serialized reads cannot overwrite a newer definition with an older in-flight read.
    typesRefresh = typesRefresh.then(async () => {
      agentTypes = await loadAgentTypes();
    });
    return typesRefresh;
  };
  const runToolWithAgentTypes: typeof runAgentTool = async (session, d, name, args) => {
    const result = await runAgentTool(session, d, name, args);
    if (teamDelTurno && !readStrangers) readStrangers = isForeignCall(name, args, JSON.stringify(result.response ?? ""));
    if (name === "Write" || name === "Edit" || name === "MultiEdit" || name === "bash") await refreshAgentTypes();
    return result;
  };
  // History hardening — ver `lib/agent/historial-saneado.ts`. Del navegador
  // sólo se acepta un NOMBRE de herramienta que exista, sin argumentos, y un
  // resumen acotado. Vive fuera para que el arnés de evals reproduzca una
  // conversación con el MISMO saneado que aplica esta ruta.
  // 🔴 H4 · EL HISTORIAL SALE DE LA BASE, como la transcripción de Claude Code
  // (`lib/agent/transcripcion.ts`): con los argumentos de cada llamada y sus
  // resultados, los viejos vaciados con su marca. Lo escribió el servidor; nada
  // del navegador entra. El del navegador queda sólo para las conversaciones sin
  // ninguna transcripción todavía (anteriores a H4), con su saneado de siempre.
  // Fail-soft: si la base no contesta, el turno sigue con el del navegador.
  // EL CHAT DEL EQUIPO (lib/agent/plegar-equipo.ts): en un proyecto con
  // miembros, los mensajes entre personas viajan en su sobre delante del turno
  // siguiente, y los del final delante de la petición de ahora. Sin miembros,
  // las filas de siempre y nada más (byte-idéntico).
  // Primero la pregunta barata (¿hay miembros?): casi ningún proyecto los tiene.
  const genteDelProyecto = (await proyectoCompartido(projectId).catch(() => false))
    ? await personasDelProyecto(projectId).catch(() => [])
    : [];
  // The team's messages are Len's conversation: the assistant's has only its owner.
  const compartido = genteDelProyecto.length > 1 && !asistente;
  let equipoAhora = "";
  // THE IDLE SUMMARY (spec local 2026-11-13-conversar-todo-el-mes, piece B): a newer turn of the conversation
  // cancels the summary that was armed for it — its timer, or the call if it is being written right now —,
  // before the rows are read: nothing may change them under this turn.
  const idleKey = `${projectId}:${charlaDelTurno}`;
  cancelIdleSummary(idleKey);
  let filasDelHistorial: FilaDelHistorial[] = [];
  // A11 · LA CHARLA ENTERA desde la última marca de resumen, como Claude Code
  // (spec local 2026-10-25-a11-continuity): sin ventana de turnos. Sólo crece por
  // el final, así que lo de delante sigue en caché hasta el próximo resumen.
  const loadRows = async (): Promise<void> => {
    if (compartido) {
      const crudas = await filasParaElHistorialConEquipo(projectId, charlaDelTurno).catch(() => []);
      // Quien ya dejó el proyecto (autor o mencionado) se nombra igual en el sobre.
      const enElProyecto = new Set(genteDelProyecto.map((p) => p.userId));
      const fuera = [...new Set(crudas.filter((f) => f.tipo === "persona").flatMap((f) => [f.autorId ?? "", ...(f.menciones ?? [])]))].filter(
        (id) => id && !enElProyecto.has(id),
      );
      const nombres = await nombresDeUsuarios(fuera).catch(() => new Map<string, string>());
      const plegado = plegarEquipo(crudas, genteDelProyecto, userId, (id) => nombres.get(id) ?? null);
      filasDelHistorial = plegado.filas;
      equipoAhora = plegado.ahora;
    } else {
      filasDelHistorial = await turnosParaElHistorial(projectId, charlaDelTurno).catch(() => []);
    }
  };
  await loadRows();
  // THE COLD RETURN (spec local 2026-11-13-conversar-todo-el-mes, piece A): if the conversation's last
  // model call ended long ago, the provider's cache is gone and this turn sends the history trimmed
  // (`coldTrim`), leaving this mark on its row so the next turns rebuild the same bytes. Read off the rows
  // just loaded — no query of its own, as Claude Code measures its idle time from the messages it holds.
  // Rows that do not say when they ended make a warm turn: the history goes whole, as before.
  const lastModelCallEnded = lastModelCallEndedAt(filasDelHistorial);
  const conversationInCache = lastModelCallEnded !== null && !isColdReturn(Date.now() - lastModelCallEnded);
  let coldMark: ColdTrimMark | null = isColdReturn(lastModelCallEnded === null ? null : Date.now() - lastModelCallEnded) ? COLD_TRIM_MARK : null;
  // THE IDLE SUMMARY: this turn came back cold, and a summary may be waiting on the conversation's last turn,
  // written while it sat idle. It becomes that row's mark and the rows are read again — the history now
  // starts at the summary —, and it replaces the trim: there is nothing old left to trim. Claude Code's rule:
  // «the summary is used on your next message if the prompt cache has expired». A warm turn never looks.
  if (coldMark && idleSummaryEnabled() && (await promoteIdleSummary(projectId, charlaDelTurno).catch(() => false))) {
    await loadRows();
    coldMark = null;
  }
  // A summary still waiting on a row after that was not used and never will be: the conversation goes on
  // with this turn (a warm return), or it sits on a turn that is no longer the last. It is dropped, as Claude
  // Code drops the one it holds when a newer request arrives; left there it would be read with every turn.
  // Nothing the history sends reads it, so this turn does not wait for it.
  if (filasDelHistorial.some((fila) => fila.transcript?.idleSummary)) void clearPendingIdleSummaries(projectId, charlaDelTurno).catch(() => {});
  const pideAhora = compartido ? quienPide(genteDelProyecto.find((p) => p.userId === quien) ?? null) : "";
  // El historial se ARMA más abajo, después de conseguir las fotos de la
  // conversación (A): sin ellas, la foto de un turno anterior no tendría dónde ir.

  // PIEZA 8 · EL ENCARGO DEL TURNO, como el goal de DeepSeek: plegado de la
  // última fila con transcripción (`goalFromRows`) y armado o no según el
  // PROCESO (`goal-activation.ts`: tras un reinicio, nada lo está). Tres formas
  // de que este turno sea una RONDA: la puerta del dueño (crear: este turno es la
  // 1, como `/goal` + la primera ronda; reanudar: la siguiente) o el conductor
  // (`opts.round`). En las tres, el mensaje del turno es el de ronda de DeepSeek,
  // y queda en la conversación como allí. Armar espera a que el turno empiece de
  // verdad (pasada la puerta de créditos): una salida temprana no deja nada armado.
  // Lo plegado se guarda aparte: un turno que cae sin transcripción deja su foto
  // sólo si la cambió (`stateOnlyTranscript`, lote 7-8).
  const goalPlegado: GoalSnapshot | null = goalFromRows(filasDelHistorial);
  let goalActual: GoalSnapshot | null = goalPlegado;
  let goalArmado = goalActivation(projectId, goalActual?.id) === "armed";
  let rondaDelTurno: RondaDelEncargo | null = null;
  let ronda: GoalSnapshot | null = null;
  if (opts.round) {
    // La reserva del conductor sólo vale para la revisión EXACTA, activa y
    // armada (el `validReservation` de DeepSeek): si algo la movió entre medias,
    // no corre.
    const g = goalActual;
    if (!g || !goalArmado || g.phase !== "active" || g.id !== opts.round.goalId || g.revision !== opts.round.revision || g.roundsStarted + 1 !== opts.round.round) {
      return errorJson(409, "stale goal round", "goal_round_stale");
    }
    ronda = startRound(g);
  } else if (pedidoDelEncargo === "create" && (goalActual === null || goalActual.phase === "complete")) {
    // Con un encargo vivo, la puerta se ignora y el turno es uno normal (dos
    // pestañas): el modelo lo ve con `get_goal`.
    ronda = startRound(createGoal(goalActual, { objective: prompt }, `goal-${randomUUID()}`));
  } else if (pedidoDelEncargo === "resume") {
    try {
      if (!goalActual) throw new GoalError("no current goal", "GOAL_NOT_FOUND");
      ronda = startRound(resumeGoal(goalActual, goalActual, goalArmado ? "armed" : "disarmed"));
    } catch (err) {
      return errorJson(409, err instanceof Error ? err.message : "goal not resumable", "goal_not_resumable");
    }
  }
  if (ronda) {
    goalActual = ronda;
    goalArmado = true;
    rondaDelTurno = { goalId: ronda.id, revision: ronda.revision, round: ronda.roundsStarted };
    prompt = goalRoundPrompt(ronda, ronda.roundsStarted);
  }

  // Validate the scope payload (optional) — same shape/limits as ai-design.
  // The hint is a textual fallback; the path, when it resolves, becomes the
  // selected lines of the file (`seleccionDelLienzo`), not an id.
  let scopeHint: string | null = null;
  let scopePath: string | null = null;
  if (body?.scope && typeof body.scope === "object") {
    const raw = body.scope.outerHtml;
    if (typeof raw === "string" && raw.length > SCOPE_OUTER_MAX) {
      return errorJson(400, "scope.outerHtml too large", "scopeTooLarge");
    }
    if (typeof body.scope.hint === "string" && body.scope.hint.trim().length > 0) {
      scopeHint = body.scope.hint.trim().slice(0, 200);
    }
    if (typeof body.scope.path === "string" && body.scope.path.trim().length > 0) {
      scopePath = body.scope.path.trim().slice(0, 2000);
    }
  }

  // LOS FICHEROS DEL MENSAJE (26/10): ficheros que Len lee con Read cuando decide,
  // como en Claude Code — un PDF, uno de oficina o un CSV —, y un vídeo (27/10), que
  // sólo viaja por su dirección para ponerlo en la página. Direcciones http(s) con su
  // extensión, su nombre y su tamaño; uno inválido se descarta en silencio, como una foto.
  const leerFicheroAdjunto = (raw: unknown): AttachedFile | null => {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as { url?: unknown; name?: unknown; size?: unknown };
    const url = typeof r.url === "string" ? r.url.trim() : "";
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 120) : "";
    const size = typeof r.size === "number" && Number.isFinite(r.size) && r.size >= 0 ? Math.round(r.size) : null;
    if (!url || url.length > ATTACHED_URL_MAX || !name || size === null) return null;
    // A 3D model (.glb) already uploaded into `/models/` keeps its project-relative path so Three.js loads it directly.
    const modelKind = modelKindFromName(url);
    if (modelKind) {
      if (!url.startsWith("/models/") || url.includes("..") || url.includes("\\") || /[?#]/.test(url)) return null;
      if (size > MAX_MODEL_BYTES) return null;
      return { url, name, size, kind: modelKind };
    }
    try {
      const parsed = new URL(url, req.url);
      // A PDF, an office file or a CSV (spec local 2026-10-26-len-skills, §4.8), or a video, by its address.
      const kind = kindFromName(parsed.pathname) ?? videoKindFromName(parsed.pathname);
      if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !kind) return null;
      if (size > (videoKindFromName(parsed.pathname) ? MAX_VIDEO_BYTES : MAX_PDF_BYTES)) return null;
      // A PDF stays as before, without `kind`: the rows and the history it rebuilds don't change.
      return { url: parsed.href, name, size, ...(kind !== "pdf" ? { kind } : {}) };
    } catch {
      return null;
    }
  };
  const attachedFiles: AttachedFile[] = [];
  for (const raw of Array.isArray(body?.attachedFiles) ? body.attachedFiles : []) {
    const file = leerFicheroAdjunto(raw);
    if (file && !attachedFiles.some((f) => f.url === file.url)) attachedFiles.push(file);
  }
  attachedFiles.splice(MAX_FILES_PER_MESSAGE);

  // La puerta valida la credencial del papel que de verdad razona este turno —
  // ver lib/ai/turn-credentials.ts. Aqui vivia tambien un `PROVIDER` de Gemini
  // que solo alimentaba a los ojos; los ojos van por Fireworks y se lo resuelven
  // solos desde la politica de modelos.
  //
  // EL SEGUNDO PROVEEDOR (spec local 2026-10-16-second-provider §3.2): el turno
  // corre si ALGÚN proveedor encendido del papel `agent` tiene su clave —con
  // sólo `DEEPINFRA_API_KEY` también—. El mensaje de cuando no hay ninguno es
  // el de siempre.
  const faltaKey =
    resolveRoleProviders(mode === "dynamis" ? "odyssey" : "agent", process.env).length > 0
      ? null
      : faltaCredencial(credencialDelTurno()) ??
        `Len has no provider with a key — OPENLEN_AGENT_PROVIDERS=${process.env.OPENLEN_AGENT_PROVIDERS ?? "(default)"}`;
  if (faltaKey) return errorJson(500, faltaKey);

  // The ACTIVE document — home's data.html or the validated subpage's html —
  // es el fichero que el dueño tiene abierto en el editor. Len 2.0 NO lo recibe
  // en el contexto: lo lee con Read (plans/len-2/ficheros-plan.md, T8c).
  //
  // ⚰️ Aquí se etiquetaba con `data-op-id` para mandárselo al modelo, y una
  // página sin nada etiquetable se rechazaba con un 400 (`noTaggableElements`).
  // Con ficheros no hay nada que rechazar: una página vacía es un fichero vacío,
  // Read lo dice («This file exists and is empty») y Write lo llena,
  // como en Claude Code.
  const activeHtml = pageSlug ? project.data.pages?.[pageSlug]?.html ?? "" : project.data.html ?? "";

  // LO QUE EL DUEÑO SEÑALÓ EN EL LIENZO, como fichero y líneas — como Claude
  // Code cuenta lo que el usuario selecciona en su IDE. Ver
  // `lib/agent/seleccion-del-lienzo.ts`.
  // THE CHAT'S «@» (spec local 2026-10-27, §6.9): the mentions of the message,
  // anchored against the files as they are now. With them, the old single scope
  // is not read.
  const mentionRefs = parseMentions(body?.mentions);
  const mentioned =
    mentionRefs.length > 0
      ? await resolveMentions(mentionRefs, {
          pageHtml: (p) => (p ? (project.data.pages?.[p]?.html ?? null) : (project.data.html ?? null)),
          files: () => cargarFicherosDeLaTerminal({ projectId, userId, ...(miembro ? { personId: quien } : {}), mode, app: appDelTurno, tool: toolDelTurno, game: gameDelTurno, ownerPaid }, deps),
        })
      : null;
  const seleccion = mentioned ? null : seleccionDelLienzo({ html: activeHtml, page: pageSlug, path: scopePath, hint: scopeHint });

  // 🔴 LAS FOTOS DE LA CONVERSACIÓN (A, 2026-10-01), como en Claude Code: la de
  // este turno y la de cada turno que Len ve, conseguidas en paralelo y pegadas
  // a TU mensaje (`Message.images`), así viajan en todas las vueltas y en los
  // turnos siguientes. Antes (F5) la de este turno iba sólo en la primera
  // vuelta y la de los anteriores no iba nunca: «la nueva no me llegó».
  //
  // Las subidas propias en disco (dev) se leen del disco; las demás, con la
  // defensa SSRF de siempre (`validateUrl` + sin redirecciones + 4 MB). El
  // `signal` no es decorativo: esto corre ANTES de abrir el SSE, y una URL que
  // no responde dejaría el turno colgado. Una foto que no llega es `null`: la
  // nota lo dice y el turno sigue. Ver `lib/agent/fotos-de-la-conversacion.ts`.
  // De la más nueva a la más vieja: la del turno primero. Si no caben juntas en
  // la petición, las más viejas van sin píxeles y con su dirección, como DeepSeek
  // (`fotosQueCaben`); el turno sigue.
  // THE SCREENSHOTS LEN TOOK in earlier turns stay in the conversation (as in Claude Code and DeepSeek): the
  // ones the history still shows — after the cold trims and the budget, with nothing loaded yet — are loaded
  // with the photos, so the turn sends the same pictures the earlier ones sent.
  // A SHARED PROJECT: the history is rebuilt for whoever asks this turn. The turns another person asked come
  // back without their ~/.len/LEN.md, their skills and their MCP servers (`withoutPersonalContext`).
  const lectorDelHistorial: HistoryReader = { speakerId: quien, ownerId: userId };
  const capturasDeLen = filasDelHistorial.some((f) => f.transcript) ? screenshotAddresses(historialDesdeLaBase(filasDelHistorial, undefined, new Map(), coldMark, lectorDelHistorial)) : [];
  // UN solo orden para todas, de la más nueva a la más vieja: las fotos de cada turno, las capturas del modo
  // Diseño (Len 3.1) y lo que Len vio en él, como cuentan sus imágenes Claude Code y DeepSeek.
  const masNuevaPrimero = [...attachedImages.map((f) => f.url), ...picturesOldestFirst(filasDelHistorial, new Set(capturasDeLen)).reverse()];
  /** Las que un turno anterior dejó sin píxeles por no caber: no vuelven (`lostPhotos`), como en DeepSeek. */
  const fotosPerdidasAntes = new Set(filasDelHistorial.flatMap((f) => f.transcript?.lostPhotos ?? []));
  const fotos = fotosQueCaben(
    masNuevaPrimero,
    await conseguirFotos(masNuevaPrimero, { origen: req.url, signal: req.signal, fromFolder: (path) => readProjectFileBytes(projectId, path) }),
    undefined,
    fotosPerdidasAntes,
  );
  /** Y las que dejan de caber en ESTE turno: su fila lo dice, para que sigan así. */
  const capturasDeLenVistas = new Set(capturasDeLen);
  const fotosPerdidas = [...fotos].flatMap(([url, f]) => (f === NO_CABE && !fotosPerdidasAntes.has(url) && !capturasDeLenVistas.has(url) ? [url] : []));
  const pixelesDe = (url: string): InlineImage | null => {
    const f = fotos.get(url);
    return f && f !== NO_CABE ? f : null;
  };
  /** Len's screenshots of earlier turns that could not be loaded now, or did not fit: their messages go without
   *  pixels on this turn, and this turn's row says so, so they stay that way (`lostScreenshots`). */
  const capturasPerdidas = capturasDeLen.filter((url) => !pixelesDe(url));
  /** Las fotos de este turno que no se pudieron bajar: su nota dice que no cargaron. */
  const fotosSinVer = attachedImages.filter((f) => !pixelesDe(f.url)).map((f) => f.url);
  const attachedInlines: InlineImage[] = attachedImages
    .map((f) => pixelesDe(f.url))
    .filter((p): p is InlineImage => p !== null);
  // EL MODO DISEÑO: una captura de cada elemento, como v0 con «Apply». Comparten
  // el tope de fotos de un mensaje con las que adjunte el dueño.
  /** Dónde quedaron guardadas (Len 3.1): el historial las vuelve a pegar. */
  let capturasGuardadas: string[] = [];
  if (disenoDelTurno && disenoDelTurno.elements.length > 0) {
    const vistaDelDiseno = await vistaConCarpeta(vistaParaMedir(projectId, project, null), deps, projectId);
    const capturas = await captureDesignElements({
      html: project.data?.html ?? "",
      vista: vistaDelDiseno,
      elements: disenoDelTurno.elements,
      limit: MAX_PHOTOS_PER_MESSAGE - attachedInlines.length,
      // Si el dueño cancela el turno (■) mientras se capturan, se cortan.
      signal: req.signal,
    }).catch(() => []);
    attachedInlines.push(...capturas);
    if (capturas.length > 0) capturasGuardadas = await storeDesignCaptures(projectId, capturas).catch(() => []);
    if (capturas.length > 0) console.log(`[agent] modo Diseño — ${capturas.length} captura(s) de ${disenoDelTurno.elements.length} elemento(s)`);
  }
  if (fotos.size > 0) {
    const valores = [...fotos.values()];
    const vistas = valores.filter((f) => f && f !== NO_CABE).length;
    const noCaben = valores.filter((f) => f === NO_CABE).length;
    console.log(`[agent] fotos de la conversación — ${vistas} de ${fotos.size} a la vista${noCaben ? `, ${noCaben} sin píxeles por no caber` : ""}`);
  }
  const historialDeLaBase = filasDelHistorial.some((f) => f.transcript)
    ? historialDesdeLaBase(filasDelHistorial, undefined, fotos, coldMark, lectorDelHistorial)
    : null;
  // Nothing from the rows went to the model: nothing was trimmed, so this turn leaves no mark.
  if (!historialDeLaBase) coldMark = null;
  const history: MensajeDelHistorial[] =
    historialDeLaBase ?? sanearHistorial(body?.history, new Set(tools.map((d) => String(d.name))));
  const ventanaVisible = ventanaVisibleDe(history);
  // LA LISTA DE PROGRESO (spec local 2026-10-15): la heredada, para que el bucle
  // sepa que «hay lista», y una línea con ella SÓLO si ya no está en el historial.
  // Fail-soft: sin la base, el turno sigue sin lista.
  const listaDelTurno = todosForTurn(await latestTodoListForChat(projectId, charlaDelTurno).catch(() => null), history);
  // «CREAR» CARDS (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): what the person or the background work
  // changed on this person's cards since Len last heard, read with this request (DeepSeek's action-card status; it
  // never wakes Len). Marked delivered as of this read once the turn starts. Fail-soft: without the table, nothing.
  const tarjetasLeidasEn = new Date();
  const tarjetasCambiadas = toolsEnabled()
    ? await conPlazo(
        async () => (await import("@/lib/tools/cards/actions")).reconcileOnRead(await (await import("@/lib/tools/cards/store")).undeliveredCards(projectId, quien)),
        MEMORIA_TIMEOUT_MS,
        [],
      ).catch(() => [])
    : [];
  const estadoDeTarjetas = toolCardStatusNotice(tarjetasCambiadas);

  const state = summarizeProjectState(
    {
      data: project.data,
      title: project.title,
      subdomain: project.subdomain,
      publishedAt: project.publishedAt,
      // LA DERIVA, en una lectura aparte: `loadProject` trae el borrador, y
      // las huellas de lo publicado están en otras columnas de la misma fila.
      // Es una consulta por turno, la misma que ya hacen `toggle_module` y la
      // franja de la Bandeja. Sin ella el ESTADO dice «publicado» de una
      // release que puede ser la de anteayer, y el Agente contesta «ya
      // contesta la IA» sin llamar a una sola herramienta.
      cambiosSinPublicar: await deps.cambiosSinPublicar(projectId, userId),
      // El backend del proyecto (plans/pages-backend/design.md). Si la base no
      // contesta, el turno sigue sin el campo: `supabase status` lo dirá.
      supabase: await (deps.supabaseProject?.(projectId) ?? Promise.resolve(null)).catch((err: unknown) => {
        console.warn("[agent] no se pudo leer el backend del proyecto", err);
        return null;
      }),
      // Las Edge Functions (spec local 2026-10-11): sus nombres y la URL del
      // borrador. Si no se pueden leer, el turno sigue sin ellas.
      edgeFunctions: await (deps.edgeFunctions?.(projectId) ?? Promise.resolve(null)).catch(() => null),
      // Stripe (spec local 2026-10-21-stripe-integration): the account of each key and the endpoints.
      stripe: await (deps.stripeState?.(projectId) ?? Promise.resolve(null)).catch(() => null),
      // Project email (spec local 2026-10-22-email-integration, 6.8): the domain, its status and the month.
      email: await (deps.emailState?.(projectId) ?? Promise.resolve(null)).catch(() => null),
      // Shopify (spec local 2026-10-22-shopify-storefront, §6.7): the connected store.
      shopify: await (deps.shopifyState?.(projectId) ?? Promise.resolve(null)).catch(() => null),
      // En una app, las rutas de su carpeta (su código) y los nombres de las
      // variables del dueño. Si no se pueden leer, el turno sigue sin ellos
      // (Len saca la carpeta con la terminal; las variables, del manual).
      ...(appDelTurno || buildDelTurno || unifiedProjectEnabled()
        ? {
            ficherosDeLaCarpeta: Object.keys((await deps.projectFiles?.(projectId).catch(() => null)) ?? {}),
            ...(appDelTurno || buildDelTurno ? { envVars: await (deps.envVarNames?.(projectId) ?? Promise.resolve(null)).catch(() => null) } : {}),
          }
        : {}),
      realTerminal,
    },
    // La pagina ACTIVA: los rasgos del documento (tokens, modo, fuentes)
    // describen el que se va a editar, no siempre la Home.
    pageSlug,
  );
  // ⚰️ …y el perfil de negocio entraba al ESTADO como `negocio`. Se fue con
  // él el 2026-08-31.
  // ⚰️ Aquí se leía el catálogo del usuario de la base, porque la banda de la
  // colección llegaba VACÍA en el documento —los items se horneaban al
  // publicar— y sin esto el Agente fabricaba tarjetas inventadas.
  //
  // Dejó de hacer falta cuando cada almacén fue el fichero /datos/<almacén>.json
  // (H3), y los almacenes se retiraron a su vez el 2026-10-04: los datos de una
  // página viven hoy en su backend de Supabase.

  // 🔴 LAS TRES LECTURAS DE PERFIL SALEN JUNTAS, no en fila.
  //
  // Eran tres `await` en serie antes del primer byte: la memoria de la persona
  // y el historial de versiones aquí mismo, y la postura de esfuerzo ~170
  // líneas más abajo, dentro de `createAgentBrain`. Con la base sana no se
  // notaba; con la base degradada cada una aporta su plazo entero al TTFB, y
  // las dos acotadas tienen plazo propio (1,5 s cada una) — o sea que el peor
  // caso era la SUMA de los tres, ~3 s antes de que el usuario viera nada, en
  // vez del más lento de los tres.
  //
  // Se pueden paralelizar porque no dependen unas de otras y porque entre el
  // primer uso y el último NO hay ninguna salida temprana (comprobado: cero
  // `return Response` en ese tramo), así que ninguna de las tres se dispara
  // para un turno que iba a abortar de todas formas.
  //
  // `listVersions` entra con ellas por la misma razón, aunque el minor sólo
  // nombrara dos: estaba en serie en este mismo literal y dejarla fuera habría
  // arreglado media fila. Cada una conserva su propia degradación —las dos
  // acotadas caen a `null`, el historial a `[]`—, así que una base caída sigue
  // dando un turno, que es lo que ya hacían por separado.
  //
  // Las versiones se leen UNA vez y alimentan dos cosas: el registro de cambios
  // y lo que el dueño cambió a mano desde el último turno de Len (H07).
  const versionesDelProyecto = listVersions({ projectId, userId: userId }).catch(() => []);
  const [userMemory, esfuerzoDelUsuario, cambios, cambiosDelDueno, notasDeMemoria, gitStatus] = await Promise.all([
    // La memoria PERSONAL es de quien habla, no del dueño (lib/agent/person.ts).
    getUserMemoryBounded(quien),
    getEsfuerzoGuardado(userId),
    versionesDelProyecto.then(cambiosParaElAgente),
    // 🔴 H07 · ENTRE TURNOS, LEN SE ENTERA DE LO QUE EL DUEÑO TOCÓ. Una lectura
    // más, sólo cuando Len escribió alguna vez en esta página. Fail-soft: es
    // contexto, y no poder calcularlo deja el turno como estaba.
    versionesDelProyecto.then((versiones) =>
      loQueCambioElDueno({
        versiones,
        page: pageSlug,
        actual: stripOpIds(activeHtml),
        leerHtml: async (versionId) => {
          const html = await getVersionHtml({ projectId, userId, versionId });
          return html === null ? null : stripOpIds(html);
        },
      }),
    ),
    // LEN.md: las notas de /.len/memory, para su índice. Fail-soft y con
    // plazo, como la memoria: sin ellas el turno sigue, sin índice.
    conPlazo(async () => (await deps.memoryNotes?.list(projectId)) ?? [], MEMORIA_TIMEOUT_MS, []).catch(() => []),
    // GIT (spec local 2026-10-15-git-for-len, §5): Claude Code's git status block, at the start
    // of EVERY turn (its session start; a conversation with Len lasts days). The repository is
    // created here if the project doesn't have one. Fail-soft, with a deadline.
    gitEnabled() && deps.gitStatusForTurn
      ? conPlazo(
          () =>
            deps.gitStatusForTurn!({
              projectId,
              ownerId: userId,
              personId: quien,
              loadFiles: () => cargarFicherosDeLaTerminal({ projectId, userId, ...(miembro ? { personId: quien } : {}), mode, app: appDelTurno, tool: toolDelTurno, game: gameDelTurno, ownerPaid }, deps),
            }),
          GIT_STATUS_TIMEOUT_MS,
          null,
        ).catch(() => null)
      : Promise.resolve(null),
  ]);
  // LEN.md (plans/len-md): la memoria del PROYECTO —/LEN.md y el índice de las
  // notas— como mensaje duradero, como DeepSeek: línea base la primera vez, y
  // después sólo lo que cambió desde lo que el modelo ya ve en el historial.
  // Así lo de delante sigue en caché.
  // The person's own assistant doesn't read Len's notes on the project (spec local 2026-11-06-asistente-propio, §6.1):
  // its own memory is loaded instead, the same durable way.
  const memoryIndex = asistente ? null : buildMemoryIndex(notasDeMemoria, MEMORY_INDEX_MAX) || null;
  const memoriaDelTurno = asistente
    ? memoryMessageForTurn(
        [
          ...(asistente.agentType
            ? [
                // An agent with a file (spec local 2026-11-19-agentes-para-todos, §6.7): its memory is its own, and its
                // note for customers is what a page's visitors hear.
                { path: ASSISTANT_MEMORY, label: "what you learned about the person — yours alone, never shown to visitors", text: asistente.memory },
                { path: ASSISTANT_CUSTOMERS, label: "what a page's visitors may be told — write it only when the person asks", text: asistente.customerNote },
              ]
            : [{ path: ASSISTANT_MEMORY, label: "what your owner taught you about the business — yours to keep up to date", text: asistente.memory }]),
          {
            path: ASSISTANT_PROJECTS_PATH,
            label: "the projects you serve and what each one published — read-only; it changes when your owner publishes",
            text: projectsText(proyectosDelAsistente),
          },
          ...startedMemoryFiles(proyectosEmpezados),
        ],
        historialDeLaBase ? foldMemoryDigests(filasDelHistorial) : null,
        PROJECT_MEMORY_MAX + PROJECTS_TEXT_MAX + STARTED_TEXT_MAX,
      )
    : memoryMessageForTurn(
    [
      { path: PROJECT_LEN_MD, label: "project instructions, shared with everyone who edits this project", text: project.userBrief },
      { path: MEMORY_INDEX, label: "your notes on this project — Read a note when it is relevant", text: memoryIndex },
    ],
    // Sólo lo que entra en el historial: si el recorte dejó fuera la línea base, vuelve.
    historialDeLaBase ? foldMemoryDigests(filasDelHistorial) : null,
    PROJECT_MEMORY_MAX,
  );
  // SKILLS (spec local 2026-10-26-len-skills, §4.3): OpenLen's and the project's as a durable
  // message, like the memory (it goes again only when it changes); the speaker's own ride the
  // turn's context, like ~/.len/LEN.md. The durable one never depends on who speaks: it is built
  // without the personal ones, even where a personal skill shadows a project's.
  const skillsOn = skillsEnabled();
  const [skillsDelProyecto, skillsPersonales] = skillsOn
    ? await Promise.all([
        conPlazo(async () => (await deps.skillStore?.list("project", projectId)) ?? [], MEMORIA_TIMEOUT_MS, []).catch(() => []),
        conPlazo(async () => (await deps.skillStore?.list("personal", quien)) ?? [], MEMORIA_TIMEOUT_MS, []).catch(() => []),
      ])
    : [[], []];
  if (ofrecerSugerencias) {
    deps.toolCards = {
      insertCard: async (input) => {
        const { insertCard, toCardView } = await import("@/lib/tools/cards/store");
        return toCardView(await insertCard(input));
      },
      queued: (turnId) => queuedDirections(turnId),
    };
    const idiomaDelCatalogo = typeof body?.idioma === "string" ? body.idioma.slice(0, 10) : "en";
    deps.suggestionCatalog = async () => {
      const [{ listInstallations }, { toInstalledToolView }, { suggestionCatalog }] = await Promise.all([
        import("@/lib/tools/store"),
        import("@/lib/tools/view"),
        import("@/lib/tools/cards/catalog"),
      ]);
      const rows = await listInstallations(quien);
      return suggestionCatalog({ installed: rows.map((r) => toInstalledToolView(r, { locale: idiomaDelCatalogo, requestHost: null, plan: "pro", releaseExists: true })) });
    };
  }
  const activeDirectoryIds =
    conectores && conectores.active.size > 0
      ? (await import("@/lib/mcp-connectors/directory-entries")).activeDirectoryIdsFor(Array.from(conectores.active.values(), (e) => e.url))
      : undefined;
  const skillsDelTurno = skillsOn ? resolveSkills({ bundled: bundledSkills({ app: appDelTurno ?? null, env: process.env, tool: toolDelTurno, game: gameDelTurno, theme: themeDelTurno, toolSuggestions: ofrecerSugerencias, activeDirectoryIds }), project: skillsDelProyecto, personal: skillsPersonales }) : EMPTY_SKILL_SET;
  const presupuestoDeSkills = catalogBudgetChars(MODEL_WINDOW_TOKENS);
  const catalogoDelTurno = skillsOn
    ? skillCatalogMessage(
        skillsDelTurno.shared(),
        historialDeLaBase ? foldSkillsDigest(filasDelHistorial) : null,
        presupuestoDeSkills,
      )
    : null;
  const skillsPropias = skillsOn ? personalSkillsReminder(skillsDelTurno.modelInvocable().filter((s) => s.scope === "personal"), presupuestoDeSkills) || null : null;

  // LA ZONA DEL TURNO, resuelta UNA vez y antes del contexto: el HOY que lee
  // Len y el «hoy» que cuentan sus herramientas tienen que ser el mismo día.
  // Con el HOY en UTC, a las 19:25 de México Len llamó «ayer» a un mensaje de
  // ese día (plans/len-2/corridas/2026-10-01-resultados-humo). Leer la
  // guardada tampoco tumba el turno: si la base falla, UTC, y la herramienta lo dice.
  const zonaConocida = zonaDelCuerpo ?? (await leerZona(userId).catch(() => null));
  const zonaDelTurno = zonaConocida ?? ZONA_SIN_DATO;
  // LO QUE SE MANDA COMO TU MENSAJE, detrás del sobre del equipo: el contexto del
  // hilo o del correo, si lo hay, y lo que pediste. La fila guarda sólo lo escrito
  // (y las correcciones «↳», para el panel); si difiere de esto, guarda también
  // esto (`sentText`) para que el historial lo rehaga tal cual (A7 de Len 3.1).
  // /name (spec local 2026-10-26-len-skills, §4.5): only what the person wrote invokes a skill, never
  // the thread's or the email's context; its content goes after the prompt, as DeepSeek injects it.
  const skillsConocidas = foldLoadedSkills(filasDelHistorial);
  // And the copy of each the model has (as Claude Code compares them, by content): `skill` gives a changed one again.
  const huellasDeSkillsConocidas = foldSkillDigests(filasDelHistorial);
  const skillsPedidas = invokedSkillNames(prompt, new Set(skillsDelTurno.userInvocable().map((x) => x.skill.name))).map((n) => skillsDelTurno.get(n)!);
  // AN AGENT'S SKILLS (spec local 2026-11-19-agentes-para-todos, §6.4): the ones its file preloads go the same way as
  // the /name ones — after the prompt and kept as state —, once per conversation, as Claude Code preloads an agent's.
  const skillsInvocadas = agenteDelAsistente
    ? [...skillsPedidas, ...agentPreloads(agenteDelAsistente, new Set([...skillsConocidas, ...skillsPedidas.map((x) => x.skill.name)]), skillsDelTurno)]
    : skillsPedidas;
  // A scheduled task: the model reads DeepSeek's `[SCHEDULE REMINDER]` message, which carries the
  // prompt inside it; the row keeps the prompt (and `sentText`, this).
  // A tool's creation: no model reads this turn, and the history keeps a plain account, not the Creator's task.
  //
  // WHAT THE VISUALS SHARED (spec local 2026-11-22-visuales-de-verdad, §2; Claude Code's held views): the
  // latest state of each visual of the conversation, from its own field of the body — never part of `prompt`, which is
  // what the `/name` scan above, the chat's row and the person's language read. Only the visuals this conversation drew
  // count; the model gets one line naming them after the person's message (it travels in `textoEnviado`, so the row
  // keeps it as `sentText` and the history rebuilds it byte for byte) and reads them with `read_widget_context`. Only a
  // turn a person at a screen started carries them; with none, nothing is read and the message is byte for byte.
  const estadosPedidos = opts.round || opts.hilo || opts.email || programadaDelTurno ? [] : cleanVisualStates(body?.visualStates);
  const estadosVisuales: HeldVisualState[] =
    estadosPedidos.length > 0
      ? heldVisualStates(estadosPedidos, await widgetsOfConversation(projectId, charlaDelTurno).catch(() => new Map<string, string | null>()))
      : [];
  // WHAT CHANGED IN THE MAKER'S ARTIFACTS (spec local 2026-11-22-artifacts-de-len, §7): only on a turn the project's
  // owner typed at a screen — never a member's turn, never a project copy, never Len in the person's space, never an
  // agent outside its space, and never a server-started turn (scheduled, Len-woken, thread, email, round) —, one
  // `<system-reminder>` inside `textoEnviado` after `visualStatesReminder`, so the row keeps it as `sentText` and the
  // history replays it byte for byte. Fail-soft: a store error leaves the turn running without the line.
  // `/compact` is no message of the person's: it carries no line and follows nothing.
  const alcanceDeArtifacts: LenArtifactScope | null = asistente
    ? espacioDelTurno
      ? { projectId, maker: { assistantId: asistente.id } }
      : null
    : !espacioDelTurno && !miembro && proyectoDelChat === projectId
      ? { projectId, maker: "len" }
      : null;
  const vigilaHerramientas =
    alcanceDeArtifacts !== null &&
    lenArtifactsEnabled() &&
    !opts.round &&
    !opts.hilo &&
    !opts.email &&
    !programadaDelTurno &&
    !sinMensajeDelDueno &&
    !parseCompactCommand(prompt);
  const herramientasDelAgente: LenArtifactRow[] = vigilaHerramientas ? await lenArtifactsOf(alcanceDeArtifacts!).catch(() => []) : [];
  // When the line below was read: the turn's watcher looks in the store for what landed after it, before it subscribed.
  const cambiosLeidosEn = new Date();
  const cambiosDeHerramientas =
    alcanceDeArtifacts !== null && herramientasDelAgente.length > 0
      ? await changedSince(alcanceDeArtifacts, { toolsOf: async () => herramientasDelAgente }).catch(() => [])
      : [];
  const textoEnviado = programadaDelTurno?.sentText ?? withInvokedSkills(
    programadaDelTurno
      ? `${programadaDelTurno.framing}${chatPeerOrigin ? otherChatWorkingLine(otroChatTrabajando) : ""}`
      : `${hiloDelTurno ? `${hiloDelTurno.contexto}\n\n` : ""}${correoDelTurno ? `${correoDelTurno.context}\n\n` : ""}${opts.telegram ? `${opts.telegram.context}\n\n` : ""}${compartido ? neutralizarMarcas(prompt) : prompt}${visualStatesReminder(estadosVisuales)}${artifactChangesLine(cambiosDeHerramientas)}${otherChatWorkingLine(otroChatTrabajando)}`,
    skillsInvocadas,
  );
  // WHAT THE PERSON TYPED, for a subagent's <original_task> (lib/agent/subagents/run.ts): their own words, never
  // `argsDelTurno.prompt`, which is this composite (team context, thread, skill bodies, round framing). A turn the
  // server starts — a goal round (`ronda` also covers a goal the owner just created or resumed, whose `prompt` is
  // already the round's), a scheduled task, a code thread, Len by email, Len Watch, the subagents' notices — has no
  // one's words, so it carries none. With a team, the same escape as in the message: only the server writes marks.
  const palabrasDeLaPersona = ronda || opts.round || opts.hilo || opts.email || opts.scheduled || prompt === "" ? undefined : compartido ? neutralizarMarcas(prompt) : prompt;
  // LEN READS THE TIME (spec local 2026-10-29-tareas-programadas, §7.3): DeepSeek's time context.
  // Without a zone from the browser or saved, the reading says so instead of guessing one.
  const ahoraDelTurno = new Date();
  const timeContextDelTurno = timeContext({
    turn: filasDelHistorial.length + 1,
    now: ahoraDelTurno,
    zone: zonaConocida,
    sinceLast: sinceLastTurn(await lastTurnOfTheConversation(projectId, charlaDelTurno).catch(() => null), ahoraDelTurno),
  });
  const argsDelTurno = {
    mode,
    ...(asistente ? { assistant: true as const } : {}),
    app: appDelTurno,
    ...(buildDelTurno ? { build: buildDelTurno } : {}),
    tool: toolDelTurno,
    game: gameDelTurno,
    ...(themeDelTurno ? { theme: true as const } : {}),
    // Len in the person's space (spec local 2026-11-19-agentes-para-todos, §6.3); never an agent's own turn there.
    ...(espacioDelTurno && !asistente ? { space: true } : {}),
    realTerminal,
    zona: zonaDelTurno,
    timeContext: timeContextDelTurno,
    // Her turn from the phone: the project on the owner's screen, right after the hour (only when sent).
    ...(proyectoEnElTelefono ? { assistantViewing: viewingLine(proyectoEnElTelefono) } : {}),
    // Len's, in a project with agents related to it: whom he may write to, in his turn's context (never his prompt).
    ...(relatedAgents.length > 0 ? { relatedAgents: relatedAgentsLine(relatedAgents) } : {}),
    // El idioma de su interfaz, nombrado en el contexto (ensayo de caja del
    // 09/10: en un turno largo Len narró en inglés a quien escribía en español).
    ...(typeof body?.idioma === "string" ? { idioma: body.idioma.slice(0, 10) } : {}),
    // LOS VISUALES (spec local 2026-10-16): si lee en un teléfono, para la
    // plataforma de `read_me`. Sólo esos dos literales; otro valor no cuenta.
    ...(body?.dispositivo === "mobile" ? { dispositivo: "mobile" as const } : body?.dispositivo === "desktop" ? { dispositivo: "desktop" as const } : {}),
    // A screen that can't draw visuals (spec local 2026-11-22-visuales-de-verdad, §1): an older phone app (app key
    // without `drawsVisuals: true`) or any voice call (`drawsVisuals: false`, phone or web). Never the web chat, never
    // a turn the server started.
    ...((body?.drawsVisuals === false || (req.appKey === true && body?.drawsVisuals !== true)) && !opts.round && !opts.hilo && !opts.email && !opts.scheduled ? { visualsHidden: true as const } : {}),
    // Y el que ESCRIBE, que manda sobre el de la interfaz (Holi, 10/10): de sus
    // palabras de ahora y de las de antes en esta charla, no del historial del
    // modelo, donde van pegadas a avisos en inglés.
    writingLanguage: userWritingLanguage(prompt, filasDelHistorial.map((f) => f.userText)),
    // Lo que el dueño ajustó en el panel de diseño (vacío si no es un «Aplicar»).
    design: bloqueDeDiseno || null,
    state,
    memoryMessage: memoriaDelTurno?.text ?? null,
    skillCatalogMessage: catalogoDelTurno?.text ?? null,
    personalSkills: skillsPropias,
    connectors: conectores?.contextText || null,
    // Lo que el Agente sabe de ESTA PERSONA. Se lee por turno, no se cachea:
    // el usuario puede haber guardado algo en OTRA pestaña, en otro proyecto,
    // hace un minuto — que es justo el caso que esto existe para servir.
    userMemory,
    // LO QUE YA SE HIZO. `projectVersions` guarda cada edición con su etiqueta
    // ya escrita en español y nadie se la enseñaba al modelo. Sobrevive a la
    // ventana de la conversación, a recargar y a volver un mes después — que es
    // por qué esto vale más que ampliar la ventana.
    cambios,
    // Lo que el dueño cambió a mano desde el último turno de Len en esta página.
    cambiosDelDueno,
    // GIT: Claude Code's status block for this turn (null without git).
    gitStatus,
    artifactIndex: artifactAgent ? await artifactAgent.contextIndex().catch(() => "PROJECT DELIVERABLES: status unavailable; inspect saved state before claiming completion.\n") : null,
    // Lo que la ingestión ya sabe que se perdió en esta página. El Chat lo
    // recibe desde hace tiempo (`KNOWN ISSUES ON THIS PAGE`); el Agente no lo
    // veía por ningún lado, así que empezaba a ciegas una conversación sobre
    // un fallo que el sistema tenía diagnosticado por escrito.
    degradaciones: project.data?.degradations ?? [],
    // Desde un hilo del código, el modelo lee también dónde y lo dicho antes;
    // la fila (y el chat) guardan sólo lo que se escribió.
    // En un proyecto con miembros, delante: lo que el equipo se dijo desde el
    // último turno y quién pide éste (lib/agent/equipo.ts).
    // (`equipoAhora` ya acaba en salto de línea: `plegarEquipo`).
    // Con miembros, lo escrito va con las marcas a mano neutralizadas: el único
    // <asked-by> que vale es el que pone el servidor (como en Claude Code).
    prompt: `${equipoAhora}${pideAhora ? `${pideAhora}\n` : ""}${textoEnviado}`,
    equipo: compartido,
    history,
    todoRestore: listaDelTurno.restoreLine,
    toolCardStatus: estadoDeTarjetas,
    attachedImages: attachedImages.map((f) => (pixelesDe(f.url) ? { ...f, visible: true } : f)),
    ...(attachedFiles.length > 0 ? { attachedFiles } : {}),
    seleccion,
    ...(mentioned ? { selecciones: mentioned.selecciones, mentionedFiles: mentioned.ficheros } : {}),
    maxPromptTokens: MAX_PROMPT_TOKENS,
  };
  const built = buildAgentMessages(argsDelTurno);
  // A11 · `/compact` (como Claude Code): el bucle resume la charla y no trabaja.
  // La fila guarda lo escrito, como cualquier turno, y la marca «manual».
  const compactCommand = parseCompactCommand(prompt);

  // ⚰️ EL PLANO B —mandar sólo el índice de secciones cuando la página no
  // cabía— se fue con el documento (Len 2.0, T8c): el contexto ya no lleva
  // ninguna página, así que el tamaño de una no puede tumbar el turno. Una
  // página enorme se lee por trozos con Read (offset/limit), como en Claude
  // Code. ⚰️ El 413 para un historial que no cupiera se fue con A11: el bucle
  // resume antes de empezar (`compactFirst`), como Claude Code.

  // LA FORMA DEL TURNO, en una línea y SIEMPRE. Ver lib/agent/forma-del-turno.ts
  // para el porqué largo; el corto es que de un turno del Agente sólo quedaban
  // dos líneas de consola y las dos eran de dinero, así que «¿qué vio el
  // modelo?» no tenía respuesta.
  //
  // NO lleva contenido: tamaños, qué bloques había, cómo viajó el documento y
  // su hash. Eso es lo que permite que vaya siempre encendida en vez de tras
  // una palanca — y la palanca es justo lo que no sirve aquí, porque hay que
  // encenderla ANTES de que pase lo que quieres ver, y los turnos que salen mal
  // no avisan. Para el contenido está el GRABADOR, que es opt-in.
  //
  // Va AQUÍ, antes de abrir el stream: un turno que muera contra el proveedor
  // —503, timeout, cancelado— deja igualmente dicho con qué salió.
  //
  // Y VA EN try/catch, que no es paranoia: la suite de esta ruta lo destapó al
  // primer intento. Diagnosticar NO puede costarle el turno a nadie — es la
  // misma regla que ya seguía el grabador, y aquí faltaba. Un campo que llegue
  // vacío por un refactor de mañana tiene que perder la línea de log, no la
  // página del usuario.
  try {
    console.log(
      lineaDeForma(
        formaDelTurno({
          projectId,
          systemPrompt: built.systemPrompt,
          contextBlock: built.contextBlock,
          history,
          turnosTotales: ventanaVisible,
          prompt,
          userBrief: project.userBrief,
          userMemory: argsDelTurno.userMemory,
          cambios: argsDelTurno.cambios,
          degradaciones: argsDelTurno.degradaciones,
          conPin: seleccion !== null || (mentioned?.selecciones.length ?? 0) > 0,
          conImagen: attachedImages.length > 0,
          activePage: pageSlug,
        }),
      ),
    );
  } catch (err) {
    console.warn("[agent] no se pudo medir la forma del turno", err);
  }

  const messages = built.messages;
  // The person's own assistant: Len's system prompt byte for byte, then its section and who it is.
  if (asistente && messages[0]?.role === "system") {
    messages[0] = { ...messages[0], content: assistantSystemPrompt(built.systemPrompt, { name: asistente.name, slug: asistente.slug, tone: asistente.tone, instructions: agenteDelAsistente?.body ?? null }) };
    // A prompt the plan mode left in the history gets its text from message 0 as it is NOW sent.
    messages.splice(0, messages.length, ...materializeSystemUpdates(messages));
  }
  // LA FOTO DE ESTE TURNO, PEGADA A TU MENSAJE (A): viaja en todas las vueltas
  // y en el cierre, como una imagen pegada en Claude Code. Antes se anclaba a
  // la primera vuelta y en la segunda Len ya no la tenía delante.
  if (attachedInlines.length > 0) messages[messages.length - 1] = { ...messages[messages.length - 1]!, images: attachedInlines };

  // PIEZA 7 · EL MODO PLAN DEL TURNO, como el de DeepSeek: plegado de la última
  // fila con transcripción y, si el dueño eligió otra cosa al mandar, gana él y
  // el modelo lo lee con la narración de DeepSeek, justo antes de su petición
  // (allí es un mensaje de usuario inyectado entre turnos). Sólo lo cambian
  // `enter_plan_mode` y `exit_plan_mode` (`deps.planMode`, más abajo); la
  // sección entra o sale del prompt en CADA petición (`withPlanSection`).
  const planPlegado = planModeFromRows(filasDelHistorial);
  /** The plan prompt travels as a later system message (DeepSeek's way); `OPENLEN_PLAN_IN_HISTORY=0`: in message 0. */
  const planEnElHistorial = planInHistoryEnabled();
  // Plan mode is Len's: the assistant's turn never enters it, whatever the composer sent.
  const planDelTurno = resolveTurnPlanMode({ folded: planPlegado, selected: asistente ? null : planElegido });
  let planActivo = planDelTurno.active;
  /** ALINEAR CON DEEPSEEK · ¿cambió este turno el estado de la charla (modo plan o
   *  encargo)? Allí es un evento duradero en el momento, haya o no más en el
   *  turno; aquí decide que la fila se guarde aunque no haya texto ni tarjetas, y
   *  que cuente como duradero para marcarla cortada (`corteDelTurno`, H05). */
  const estadoCambiado = () => planActivo !== planPlegado || goalActual !== goalPlegado;
  if (planDelTurno.notice) messages.splice(messages.length - 1, 0, { role: "user", content: planDelTurno.notice });

  // LA DIRECCION A LA QUE SE LE PUEDE CORREGIR EL RUMBO. El SSE es de una sola
  // via, asi que la correccion del usuario entra por otra peticion
  // (POST /api/agent/dirigir) y necesita saber a que turno va.
  const upstreamAbort = new AbortController();
  /** El cliente cerró la conexión a media faena. Desde 2.1 eso NO para el
   *  turno (ver `cancel()` abajo): sólo se apunta, para el registro y para
   *  avisar al usuario cuando termine sin nadie mirando. */
  let clienteSeFue = false;
  /** Lo paró alguien a propósito (■, o el plazo de Len-Bench): entonces no se
   *  avisa de que terminó, porque quien lo paró ya lo sabe. */
  let canceladoAProposito = false;
  // Desde la app del teléfono no hay sesión que traiga el correo: se lee de la base.
  const ownerEmail = await correoDelUsuario(userId).catch(() => null);
  // WHAT LEN HAD READ, TO SEED THIS TURN (F3 of Len 3.1, seen in production 30/10–06/11). Claude Code keeps its
  // read-state for the whole session; here it is rebuilt at each turn, and until 12/11 it was rebuilt short twice:
  // from the chat's LAST row even when that was the «published» note (`savedReadState`), and looking the files up
  // among the PAGES only, so every file of the folder an app's turn had read or written was «not read» in the
  // next one. The folder is loaded only when the saved state names one of its files.
  const savedReads = historialDeLaBase ? savedReadState(filasDelHistorial) : [];
  const folderOfSavedReads: Record<string, string> = savedReads.some((l) => isFolderPath(l.ruta) && leerFichero(project.data, l.ruta) === null)
    ? ((await deps.projectFiles?.(projectId).catch(() => null)) ?? {})
    : {};
  const agentSession: AgentSession = {
    skills: skillsDelTurno,
    // What the visuals shared, as the open turn holds it now: a correction or an answer can replace it mid-turn.
    visualStates: () => visualStatesOf(turnoId),
    // What the conversation already loaded, as state (as Claude Code keeps it), and what /name
    // put in this message: `skill` answers «already loaded» for them.
    loadedSkills: new Set([...skillsConocidas, ...skillsInvocadas.map((x) => x.skill.name)]),
    loadedSkillDigests: new Map([...huellasDeSkillsConocidas, ...skillsInvocadas.map((x): [string, string] => [x.skill.name, skillDigest(renderSkillContent(x))])]),
    // What a `skill` call answered in THIS turn (DeepSeek's `turnLoads`): `propose_action` needs its skill here.
    turnSkillLoads: new Set<string>(),
    projectId,
    userId,
    // LA TERMINAL REAL: el turno tiene la caja del proyecto y su fila en el libro.
    turnId: turnoId,
    // The box is for the owner's paid plan (spec local 2026-11-05-modo-juego-design, §11).
    ownerPaid,
    ...(miembro ? { personId: quien } : {}),
    // Len Watch works in a COPY of the project and writes in the parent's chat: what belongs to the project itself, like an
    // artifact's row, is refused there (spec local 2026-11-22-artifacts-de-len, §1).
    ...(proyectoDelChat !== projectId ? { inProjectCopy: true as const } : {}),
    // Nobody started it (ruling R24): a goal round, or a turn the server started — a scheduled task, Len Watch, «Hazlo»
    // (launchEventTaskTurn: a press on an event card that approves only the card's action), the subagents' notices, a
    // message, a visitors' card. `set_theme` refuses there. Not `ask_len` with what the owner typed to their own
    // assistant: the owner asked (lib/agent/unattended.ts).
    ...(isUnattendedTurn(opts) ? { unattended: true as const } : {}),
    mode,
    app: appDelTurno,
    ...(buildDelTurno ? { build: buildDelTurno } : {}),
    tool: toolDelTurno,
    game: gameDelTurno,
    ...(themeDelTurno ? { theme: true as const } : {}),
    ...(espacioDelTurno && !asistente ? { space: true as const } : {}),
    // El idioma del panel, para los hallazgos de la revisión de seguridad de `publish`.
    ...(typeof body?.idioma === "string" ? { uiLocale: body.idioma.slice(0, 10) } : {}),
    // Coordenadas compartidas en esta sesión del navegador para `search_places` (nunca guardadas en DB).
    ...(body?.userLocation !== undefined ? { userLocation: (await import("@/lib/agent/places-tool")).parseUserLocation(body.userLocation) } : {}),
    // Los PDF de la conversación (26/10), por la ruta con la que Read los abre:
    // los de este mensaje y los de los turnos que Len ve.
    // A video only travels by its URL; a 3D model lives directly in `/models/`: neither goes to Read or `/.openlen/attachments`.
    attachments: new Map(
      [...attachedFiles, ...filasDelHistorial.flatMap((f) => filesOf(f.attachedFiles))].filter((f) => !isVideoFile(f) && !isModelFile(f)).map((f) => [attachmentPath(f), f] as const),
    ),
    // H3 — la memoria que va en el contexto cuenta como LEÍDA, como el CLAUDE.md
    // que Claude Code siembra al empezar: se le añade una línea sin un Read.
    leidos: new Map([
      // H4 · y lo que el turno anterior dejó leído, si no cambió y sigue a la
      // vista (lo leído, como lo apunta Claude Code). Cada fichero, con el mismo
      // texto que le daría Read (`sitioDe`: la carpeta primero, luego las páginas);
      // la memoria (LEN.md) va aparte.
      ...(historialDeLaBase
        ? leidosSembrados(savedReads, historialDeLaBase, (ruta) => {
            // A memory note lives in `lenMemoryNotes`, neither among the pages nor in the folder: it is looked up
            // in the notes this turn already loaded, as Read gives it (F3, battery 1 of Len 3.1, 16/11).
            const noteName = noteNameOf(ruta);
            if (noteName !== null) {
              const note = notasDeMemoria.find((n) => n.name === noteName);
              return note ? serializeNote(note) : null;
            }
            const file = isFolderPath(ruta) ? folderOfSavedReads[ruta] : undefined;
            if (file !== undefined) return file;
            const html = leerFichero(project.data, ruta);
            return html === null ? null : sinOpIds(html);
          })
        : []),
      ...memoriaSembrada({
        personal: userMemory,
        project: asistente ? null : (project.userBrief ?? null),
        index: memoryIndex,
        ...(asistente ? { assistant: asistente.memory } : {}),
        ...(asistente?.agentType ? { assistantCustomers: asistente.customerNote } : {}),
      }),
    ]),
    // Lo que el usuario acaba de escribir. Sin esto ninguna herramienta puede
    // contrastar lo que el modelo hace con lo que se le pidió — ver `userPrompt`.
    userPrompt: prompt,
    page: pageSlug,
    // Alimenta la etapa de imágenes de `preparePage`, que sin él se saltaba en
    // TODA edición del Agente. El sembrado de marca que viajaba a su lado se
    // fue con el perfil el 2026-08-31.
    brief: project.brief ?? null,
    ownerEmail,
    imageEditsThisTurn: 0,
    photoSearchesThisTurn: 0,
    busquedasVaciasSeguidas: 0,
    // Lo que el usuario escribió ESTE turno. Lo usa `publicar` para no
    // reclamar un subdominio que el dueño nunca dijo — ver su comentario.
    mensajeDelUsuario: prompt,
    earlierOwnerWords: () => ownerWordsOfConversation(projectId, charlaDelTurno),
    userBrief: project.userBrief,
    zonaHoraria: zonaDelTurno,
    // The person's own assistant never changes the project: the session refuses writes, whatever the model was told.
    ...(asistente
      ? {
          readOnly: true as const,
          assistant: {
            id: asistente.id,
            name: asistente.name,
            // Its folder of artifacts is /.artifacts/<slug>/ (`artifactFolderOf`): the guard of Write and `publish_artifact` read it here.
            slug: asistente.slug,
            projects: proyectosDelAsistente.map((p) => ({ id: p.projectId, title: p.title?.trim() || p.projectId })),
            started: (proyectosEmpezados ?? []).map((p) => ({ id: p.projectId, title: p.title?.trim() || p.projectId })),
            ...(proyectoEnElTelefono ? { viewing: proyectoEnElTelefono } : {}),
            // Its home is the person's space (spec local 2026-11-19-agentes-para-todos, §6.4): it may write there.
            inSpace: espacioDelTurno,
            ...(asistente.agentType ? { withAgentFile: true } : {}),
            // Len's message started it, not its person: what needs their words is refused (lib/agent/tools.ts).
            ...(wokenByLen ? { woken: true as const } : {}),
            // Nobody typed it — its scheduled task, or Len's message —: `message_len` passes no owner words.
            ...(opts.scheduled ? { serverStarted: true as const } : {}),
          },
          // What the owner attached travels with the request she passes to Len (spec local 2026-11-16, §5.4.7).
          ...(attachedImages.length || attachedFiles.length ? { ownerAttachments: { images: attachedImages, files: attachedFiles } } : {}),
        }
      : {}),
    // Len's side: whom `message_agent` may reach, with the home each one's turn runs in.
    // Not from the free Len, nor the other chats below: what they would do is paid with credits.
    ...(relatedAgents.length > 0 && !pideLenGratis ? { relatedAgents: relatedAgents.map(({ id, name, homeProjectId }) => ({ id, name, homeProjectId })) } : {}),
    // And an agent's message woke him with none of his owner's words: what needs them is refused (lib/agent/tools.ts).
    ...(wokenByAgent ? { wokenByAgent: true as const } : {}),
    // Paso 2b: a peer chat message woke this turn without the user's words: refuse publish/schedule/MCP.
    ...(wokenByPeer ? { wokenByPeer: true as const } : {}),
    // Paso 2b: cross-session chat context scoped strictly to the acting speaker (`quien`).
    ...(!(opts.scheduled && isToolCreationOrigin(opts.scheduled.origin)) && !pideLenGratis
      ? {
          peerChats: {
            userId: quien,
            chatId: charlaDelTurno,
            ownerWords: !opts.scheduled && !opts.round && !opts.hilo && !opts.email ? prompt : null,
            incomingHopChain: chatPeerOrigin?.hopChain ? [...chatPeerOrigin.hopChain] : [],
            locale: typeof body?.idioma === "string" ? body.idioma.slice(0, 10) : null,
          },
        }
      : {}),
    ...(childChatsEnabled() && !asistente && !pideLenGratis ? { childChats: { spark: sparkSubagents, proposed: 0, planning: () => planActivo } } : {}),
  };
  // LEN'S SUBAGENTS (spec local 2026-11-01-subagentes-de-len): on unless OPENLEN_SUBAGENTS=0, and not in a Len Watch
  // worktree (its row lives in another project's chat, where no notice turn could follow it).
  /** A server turn that carries the queued notices to an idle Len, as `personId` (DeepSeek: a notice to an idle
   *  parent starts a new request). It takes them when it starts; one that never starts lets the next one launch. */
  const launchNoticeTurn = (pid: string, personId: string): void =>
    launchSubagentNoticeTurn({
      userId: personId,
      projectId: pid,
      filaId: randomUUID(),
      timeZone: zonaConocida ?? "",
      locale: typeof body?.idioma === "string" ? body.idioma.slice(0, 10) : "en",
      // This turn's pins: the turn that carries the results keeps its effort and mode (and its cache).
      effort: esfuerzoDelTurno,
      // In this turn's chat: its children are its own (spec local 2026-11-28-varios-chats-como-claude-code).
      chat: { kind: "stored", owner: { projectId: pid, assistantId: null }, conversationId: charlaDelTurno, titleIfNew: "" },
      ...(typeof body?.mode === "string" ? { mode: body.mode } : {}),
      ...(teamDelTurno ? { team: teamDelTurno } : {}),
      takeNotices: () => {
        setNoticeTurnPending(noticeKey, false);
        const notices = takeNotices(noticeKey);
        // A child's message is not how its run ended: only a settlement is marked delivered.
        for (const n of notices) if (!n.message) void markNoticeDelivered(n.id).catch(() => false);
        return notices;
      },
      onStart: async () => {},
      fail: async (fallo) => {
        setNoticeTurnPending(noticeKey, false);
        // A child chat that only waited for them ends here: nothing else will say how it went.
        if (isChildChat) {
          await childTurnEnded({ chatId: charlaDelTurno, personId, byPerson: false, how: "stopped", reason: fallo?.code ?? "failed", text: "", files: [], locale: idiomaDelTurno }).catch(() => {});
        }
      },
    });
  // Se guarda para las rutinas, que corren sin navegador. Nunca tumba el turno.
  if (zonaDelCuerpo) {
    void guardarZona(userId, zonaDelCuerpo).catch((e) => console.error("[agent] zona", e));
  }
  // Quién razona vive en `lib/agent/brain` — el MISMO sitio del que tiran los
  // evals. Tenerlo aquí dentro ya dejó a la batería midiendo Gemini después de
  // que el Agente pasara a DeepSeek, sin que nada fallara.
  // El razonamiento no llega al loop, pero es vida: lo que el modelo piensa
  // rearma el reloj de silencio, que se crea más abajo con el stream.
  const pensando = { vivo: (): void => {} };
  // LA CAPA 0 DE LEN 3.1 (spec local 2026-10-24-len-3-1-layers-0-1, §4.4): una
  // fila por llamada al proveedor, con sus huellas y su caché, y el aviso
  // `[cache-break]` cuando la caché cae. Sólo telemetría: no espera, no lanza y
  // no cambia un byte de lo que recibe el modelo. `OPENLEN_STEP_TELEMETRY=0` la apaga.
  const stepRecorder =
    process.env.OPENLEN_STEP_TELEMETRY === "0"
      ? null
      : createStepRecorder({
          projectId,
          turnId: turnIdDelCliente ?? turnoId,
          hasHistory: filasDelHistorial.length > 0,
          store: stepStore(),
          log: console.warn,
          mode,
        });
  // THE COLD RETURN: this turn's first call reads little from the cache on purpose; the telemetry says why.
  if (coldMark) stepRecorder?.onColdTrim();
  const brain = createAgentBrain({
    ...(stepRecorder ? { onCall: stepRecorder.onCall } : {}),
    alPensar: () => pensando.vivo(),
    tools,
    requestId: projectId,
    signal: upstreamAbort.signal,
    // Las DOS capas de esfuerzo, en el orden que resuelve `esfuerzoEfectivo`:
    // el pin de ESTE turno gana sobre la preferencia guardada de la PERSONA, y
    // `null` en las dos significa que nunca eligió, que resuelve a "auto".
    esfuerzoDelTurno,
    esfuerzoDelUsuario,
    mode,
    // El proveedor del turno anterior, si cerró hace menos de 10 min: su caché
    // sigue caliente (spec §3.4).
    preferredProvider: preferredProviderFrom(filasDelHistorial.at(-1)?.transcript, Date.now()),
  });
  /** Los créditos de un uso, CON el ajuste del respaldo: lo que el turno cobra.
   *  `perdonadoPorElBucle`: lo que el bucle estimó de los intentos fallidos sin
   *  uso del proveedor que se dejó (`AgentLoopResult.forgivenUsage`), que el
   *  `minus` del cerebro no ve. */
  type Uso = { inputTokens: number; outputTokens: number; cachedTokens: number; thinkingTokens: number };
  const creditosCobrables = (g: Uso, perdonadoPorElBucle?: Uso): number => {
    const ajuste = brain.billingAdjustment();
    const b = billedUsage(g, { ...ajuste, minus: withForgiven(ajuste.minus, perdonadoPorElBucle) });
    // Len and Odyssey: the list rate, exactly as `creditsForUsage` gave it. Len mini: what the providers that
    // served it charged OpenLen (spec local 2026-12-18-len-mini §5). The ledger's `listCenticredits` stays the list.
    return creditsForTurnMode(mode, b, brain.creditRate(), servedByOf(brain));
  };

  // HER FILE'S FIRST MESSAGE GOES ONCE (spec local 2026-11-19-agentes-para-todos, §6.4): her place on the web and the
  // phone both send it to an empty conversation; the one that claims it runs, the other is told before any model call.
  const aperturaReclamada = asistente !== null && body?.opening === true;
  if (aperturaReclamada && asistente && !(await claimOpening(asistente.id))) {
    return errorJson(409, "this agent's first message was already sent", "already_opened");
  }

  const sse = new ReadableStream<Uint8Array>({
    async start(controller) {
      const channel = sseChannel(controller, { latidoMs: LATIDO_MS });
      const reloj = relojDeSilencio(SILENCIO_MS, () => upstreamAbort.abort());
      pensando.vivo = reloj.vivo;
      // Lo que se le manda al dueño es señal de vida; los latidos del canal no
      // pasan por aquí (ver `relojDeSilencio`).
      const emit: typeof channel.emit = (evento, datos) => {
        reloj.vivo();
        channel.emit(evento, datos);
      };
      const close = () => channel.close();
      // LO QUE YA ES IRREVERSIBLE. Vive FUERA del try a propósito: si el bucle
      // revienta, `result` no existe y ésta es la única memoria de que el turno
      // ya escribió en la base. Misma idea que `cambioDurable` en el Chat
      // clásico (ai-design), que es la superficie hermana.
      let mutoDurable = false;
      /** Si el turno se CORTÓ a medias habiendo cambiado algo, con qué código.
       *  Vive fuera del try por lo mismo que `mutoDurable`: lo lee el `finally`
       *  al escribir la fila. Ver `corteDelTurno`. */
      let corte: AgentErrorCode | null = null;
      /** Cómo acabó el turno, para la última fila de la capa 0 (`stepRecorder`). */
      let finDelTurno: string | null = null;
      /** A5 · por qué paró, para la fila (`endReason`); null = terminó. */
      let motivoDelFin: AgentErrorCode | null = null;
      /** Lo paró el dueño con ■ (no el perro del silencio): va en la
       *  transcripción y el historial siguiente lo dice (`MARCA_DE_TURNO_DETENIDO`). */
      let detenido = false;
      // EL REGISTRO DEL TURNO, del lado del SERVIDOR. Los tres viven fuera del
      // try por el mismo motivo que `mutoDurable`: quien los vuelca es el
      // `finally`, y el turno que hay que poder leer después es el que revienta.
      //
      // Hasta hoy la transcripción la escribía SÓLO el navegador al terminar de
      // leer el stream (`persistTurn` en chat-panel.tsx). Si el socket moría
      // fuera de banda —pestaña cerrada, panel desmontado al cambiar de
      // pestaña, reinicio del box— no se escribía nada, aunque el cambio ya
      // viviera en la base: el usuario pulsaba «Reintentar» y se aplicaba dos
      // veces. Y de un turno que falló no quedaba el MOTIVO, sólo la tarjeta.
      const diario = crearDiarioDelTurno();
      // El texto, las tarjetas y si cambió el documento: la fila que se guarda
      // al final. Vive en `lib/agent/registro-del-turno.ts` para que el arnés
      // de evals componga la MISMA fila al juzgar un turno cortado.
      const registro = crearRegistroDelTurno();
      /** How many visuals this turn drew: the place of the next one (`widgetIdOf(filaId, k)`). */
      let visualesDibujados = 0;
      /** H4 · lo que vio el modelo en este turno (`AgentLoopResult.transcripcion`). */
      let transcripcionDelTurno: Message[] | null = null;
      let messagesBeforeLoopForSideQuestion: readonly Message[] | null = null;
      /** LEN 3.1 · lo que el turno lleva visto, mientras corre (`liveTranscript`
       *  del bucle): va a la fila en curso con el avance, y la fila se queda con
       *  ello si el proceso muere antes de cerrar. */
      let readLiveTranscript: (() => Message[]) | null = null;
      /** A11 · la marca del último resumen del turno (`compactionMark`), para la fila. */
      let marcaDelTurno: CompactionMark | null = null;
      /** THE IDLE SUMMARY: the turn compacted — pruned, summarized or both. What it had sent is no longer what
       *  the provider has cached from its first calls, so its idle summary is not armed. */
      let compactedThisTurn = false;
      // ⚰️ Aquí se recogía `suiteDelTurno`, CÓMO QUEDABA LA SUITE DE LA PÁGINA
      // al cerrar el turno. Lo llenaba el veredicto de los ojos (`verifyTurn`),
      // retirado el 2026-10-06 con las promesas rotas (plans/crear-es-len,
      // tarea 10); sin él no lo llenaba nadie y la escritura del final era
      // código muerto. `lib/agent/pruebas-de-la-pagina.ts` sigue.
      // LO QUE COBRÓ EL TURNO (centicréditos) y CUÁNDO EMPEZÓ: el cierre del chat
      // los enseña (plans/new-chat/, decisión de Jesús del 03/10), en el `done` y
      // en la fila para que no desaparezcan al recargar. `null` = aún no se cobró.
      let cobrado: number | null = null;
      /** Pieza 8 · la ronda del encargo que este turno dejó en marcha: el aviso
       *  del final (push) no sale, sale al final de la cadena. */
      let siguienteFila: string | null = null;
      const empezo = Date.now();
      // LEN 2.1 · LA FILA DEL TURNO, ABIERTA MIENTRAS TRABAJA (diagnóstico
      // §4.4 punto 2). El turno ya no muere con el cliente, así que quien
      // vuelva a mirarlo —otra pestaña, el móvil, la misma tras perder la red—
      // lo encuentra en su fila: se abre `en_curso` pasada la puerta de
      // créditos, se va llenando (`avance`, como mucho cada 2 s) y se cierra
      // ANTES del `done` (`cerrarFila`), para que la fila ya esté completa
      // cuando el cliente se entera de que acabó.
      const filaId = turnIdDelCliente ?? turnoId;
      ledgerRefId = filaId;
      // The answer a «Crear» card follows (spec local 2026-11-04-herramientas-hechas-por-len, §4.10).
      agentSession.chatRowId = filaId;
      agentSession.conversationId = charlaDelTurno;
      /** Lo que el usuario escribió a media faena, con la misma forma que el
       *  panel (`↳`): si no está el panel, la fila la escribe el servidor. */
      const correcciones: string[] = [];
      const textoDelUsuario = () => [prompt, ...correcciones.map((c) => `↳ ${c}`)].join("\n");
      let filaAbierta = false;
      let filaCerrada = false;
      /** The person's own assistant was deleted while it answered: no row, no push (see `closeRowOnce`). */
      let asistenteBorrado = false;
      /** What waited for this turn's recipient — the agent, from Len; or Len, from the project's agents —, claimed by this
       *  turn's row (a turn a person started, decision 9 of «Len y el agente conversan»), and whether the model was handed
       *  it. What it never got, or what a turn that left no row claimed, goes back to waiting (`closeRowOnce`). */
      let rideAlong: HeldMessages | null = null;
      let rideAlongHanded = false;
      /** Paso 2b: held cross-session peer messages waiting for this chat, claimed on a person's turn. */
      let peerRideAlong: HeldPeerMessages | null = null;
      let peerRideAlongHanded = false;
      /** Mid-turn person writes on the agent's tools bus (spec local 2026-11-22-artifacts-de-len, §4). */
      let toolWatch: ReturnType<typeof watchLenArtifactChanges> | null = null;
      /** The turn's row was written at its close (`closeRowOnce`). */
      let rowWritten = false;
      /** Screenshots the loop dropped because the provider refused a request for its images
       *  (`AgentLoopResult.offloadedScreenshots`): the row keeps them lost, like the ones that did not fit. */
      let capturasQuitadas: readonly string[] = [];
      /** H4 · lo que vio el modelo, como lo guarda la fila; de aquí sale el
       *  historial del turno siguiente. Lo usan el cierre y, a mitad de turno, el
       *  avance (con `partial`). */
      const transcriptForRow = (mensajes: readonly Message[]): TranscripcionGuardada => ({
        ...transcripcionParaGuardar(mensajes, agentSession.leidos ?? new Map()),
        // Quién atendió el final del turno y cuándo: el siguiente lo
        // prefiere mientras su caché siga caliente (spec §3.4).
        provider: { id: brain.lastProvider(), at: new Date().toISOString() },
        // Pieza 7: y si cerró en modo plan, que es de donde se pliega el
        // estado del turno siguiente.
        ...(planActivo ? { planMode: true as const } : {}),
        // Pieza 8: y el encargo como queda, que es de donde lo pliega el siguiente.
        ...(goalActual ? { goal: goalActual } : {}),
        // El ■ del dueño, para que el turno siguiente lo sepa.
        ...(detenido ? { detenido: true as const } : {}),
        // Los avisos con los que razonó este turno, para que su
        // razonamiento (que vuelve en el historial) tenga su aviso al
        // lado y no se lea como de AHORA. Como DeepSeek.
        ...(built.ok && built.avisos ? { avisos: built.avisos } : {}),
        // Y el contexto con el que se mandó, que vuelve en su sitio:
        // sin él la petición siguiente dejaba de coincidir con ésta
        // justo donde empezaba este turno (sin caché).
        ...(built.ok && built.contextBlock ? { contexto: built.contextBlock } : {}),
        // THE COLD RETURN: this turn sent what came before it trimmed; the next ones repeat that trim.
        ...(coldMark ? { coldTrim: coldMark } : {}),
        // LEN.md: la memoria del proyecto que llevó este turno y lo que
        // el modelo conoce desde ahora (plans/len-md). Vuelve en su sitio.
        ...(memoriaDelTurno ? { memoria: memoriaDelTurno.text, memoriaHuellas: memoriaDelTurno.digests } : {}),
        // Skills: the catalog this turn sent and the digest the model knows from now on.
        ...(catalogoDelTurno ? { skills: catalogoDelTurno.text, skillsDigest: catalogoDelTurno.digest } : {}),
        // And what this turn loaded, as state, for the next ones.
        ...cargadasEnEsteTurno(agentSession.loadedSkills, skillsConocidas),
        // And the copies it gave that the history didn't have: a new skill, or one whose text changed.
        ...skillDigestsToSave(agentSession.loadedSkillDigests, huellasDeSkillsConocidas),
        // Len 3.1: las fotos que no se vieron y las capturas del modo
        // Diseño, para que el historial rehaga este mensaje tal cual.
        ...(fotosSinVer.length > 0 ? { unseenPhotos: fotosSinVer } : {}),
        ...(capturasPerdidas.length + capturasQuitadas.length > 0 ? { lostScreenshots: [...new Set([...capturasPerdidas, ...capturasQuitadas])] } : {}),
        ...(fotosPerdidas.length > 0 ? { lostPhotos: fotosPerdidas } : {}),
        ...(planDelTurno.notice ? { planNotice: planDelTurno.active ? ("on" as const) : ("off" as const) } : {}),
        ...(capturasGuardadas.length > 0 ? { designCaptures: capturasGuardadas } : {}),
        // Y tu mensaje como se mandó, si no es lo que guarda la fila:
        // una corrección «↳» es su propio mensaje en la transcripción, y
        // el mensaje que abrió el turno no se reescribe (DeepSeek, `steering/message`).
        // And when the row cuts it (`ROW_USER_TEXT_MAX`): the next turn would rebuild it cut (Len 3.2, G6).
        ...(textoEnviado !== textoDelUsuario().slice(0, ROW_USER_TEXT_MAX) ? { sentText: textoEnviado } : {}),
      });
      /** Qué copia de lo visto tiene ya la fila: el latido corre cada 2 s mientras
       *  Len habla, y reescribir la transcripción entera sin que haya cambiado
       *  sería pagar la misma escritura una y otra vez. Cambia con cada mensaje y
       *  con cada respuesta que llega en la tanda (las que faltan llevan
       *  `TOOL_OUTCOME_UNKNOWN`). */
      let vistoGuardado = "";
      const huellaDeLoVisto = (m: readonly Message[]): string =>
        `${m.length}:${m.at(-1)?.functionResponses?.filter((f) => f.response.error !== TOOL_OUTCOME_UNKNOWN).length ?? 0}`;
      const avance = crearAvance(async () => {
        try {
          // LEN 3.1 · y lo que lleva visto el modelo, como Claude Code escribe su
          // transcripción entrada a entrada: si el proceso muere, queda esto.
          const visto = readLiveTranscript?.() ?? [];
          const huella = huellaDeLoVisto(visto);
          const nuevo = visto.length > 0 && huella !== vistoGuardado;
          await avanceDelTurno(proyectoDelChat, filaId, {
            userText: textoDelUsuario(),
            assistantReasoning: registro.texto,
            actions: registro.tarjetas,
            ...(nuevo ? { transcript: { ...transcriptForRow(visto), partial: true as const } } : {}),
          });
          if (nuevo) vistoGuardado = huella;
        } catch (err) {
          console.warn("[agent] no se pudo guardar el avance del turno", err);
        }
      });
      // LEN 3.1 · LO QUE VIO EL MODELO, EN CUANTO CAMBIA. Claude Code escribe cada
      // entrada de su transcripción con una cola que vacía cada 100 ms; aquí se
      // mira cada 100 ms si cambió y, si cambió, la fila sale ya (`soon`), sin
      // esperar la ventana de 2 s del texto. Un proceso que muere de golpe pierde
      // como mucho eso; uno que se apaga (SIGTERM) escribe antes lo que lleva.
      const LIVE_TRANSCRIPT_POLL_MS = 100;
      let vistoPedido = "";
      const liveTranscriptWatch = setInterval(() => {
        const visto = readLiveTranscript?.() ?? [];
        if (visto.length === 0) return;
        const huella = huellaDeLoVisto(visto);
        if (huella === vistoGuardado || huella === vistoPedido) return;
        vistoPedido = huella;
        avance.soon();
      }, LIVE_TRANSCRIPT_POLL_MS);
      (liveTranscriptWatch as { unref?: () => void }).unref?.();
      /**
       * 🔴 LA FILA DEL TURNO, PASE LO QUE PASE, y UNA vez: la llaman el final
       * bueno y el malo antes de avisar al cliente, y el `finally` por si
       * ninguno llegó.
       *
       * Se escribe SIEMPRE que el turno haya hecho algo — texto, tarjeta o
       * escritura durable. Un turno que no produjo nada (un rechazo temprano)
       * no merece fila, y la que se abrió al empezar se quita.
       *
       * FAIL-SOFT y del todo: registrar el turno no puede costarle el turno a
       * nadie. La verdad de lo que falló va en el diario (`toolResults`); ver
       * el comentario de `registrarTurnoDelServidor`.
       */
      const closeRowOnce = async (): Promise<void> => {
        if (filaCerrada) return;
        filaCerrada = true;
        clearInterval(liveTranscriptWatch);
        await avance.parar();
        // THE PERSON'S OWN ASSISTANT, deleted while it answered (DELETE /api/assistants/[id] took its conversation and
        // this open row with it): writing now would insert a row nobody can see. Fail-soft: unchecked, it's written.
        if (asistente && (await assistantById(asistente.id).catch(() => asistente)) === null) {
          asistenteBorrado = true;
          return;
        }
        // Alinear con DeepSeek: también si el turno EMPEZÓ (la fila se abrió, pasada
        // la puerta de créditos) y cambió el estado, aunque no haya hecho nada más.
        // A11 · y siempre que resumió: sin la fila se perdería la marca (un
        // `/compact` no escribe nada más).
        // And a turn a MESSAGE woke that ran to its end (ruling R4-1 of «Len y el agente conversan»): it may rightly say
        // nothing — the agent that only answered Len leaves its final text empty — but what it read is in its transcript,
        // and the mailbox marked the messages read by this row. One that never got an answer from the model leaves none,
        // as always, and its messages go back to waiting (lib/assistants/messages/wake.ts, `fail`).
        const leyoUnMensaje = wokenByMessage && filaAbierta && finDelTurno === "completed";
        if (registro.hayAlgo(mutoDurable) || (filaAbierta && estadoCambiado()) || marcaDelTurno !== null || leyoUnMensaje) {
          // Lo que vio el modelo: lo que devolvió el bucle; si reventó, lo que
          // llevaba visto, ya equilibrado (como en DeepSeek, no se pierde).
          const enVivo = transcripcionDelTurno ? [] : (readLiveTranscript?.() ?? []);
          const visto = transcripcionDelTurno ?? (enVivo.length > 0 ? enVivo : null);
          try {
            await registrarTurnoDelServidor(proyectoDelChat, {
              ...registro.fila({
                id: filaId,
                userText: textoDelUsuario(),
                page: pageSlug,
                toolResults: diario.entradas(),
                corte,
                mutoDurable,
              }),
              // `undefined` y no `null`: el tipo de la fila (`StoredChatTurn`) no
              // admite `null` y cruzado con el de la función gana él. Se guarda
              // igual: `enteroONulo` los deja los dos en NULL.
              // Si el turno no llegó a su cierre (el bucle reventó), lo que ya
              // cobraron las herramientas sigue cobrado y se dice (N42).
              centicredits: cobrado ?? (chargedByTools > 0 ? chargedByTools : undefined),
              durationMs: Date.now() - empezo,
              endReason: motivoDelFin ?? undefined,
              // A11 · si resumió, de aquí arranca el historial del turno siguiente
              // (el `compact_boundary` de Claude Code), limpia como la transcripción.
              // También sin transcripción: el turno pudo reventar tras resumir.
              ...(marcaDelTurno ? { compaction: compactionMarkForStorage(marcaDelTurno) } : {}),
              // H4 · lo que vio el modelo; de aquí sale el historial del turno siguiente.
              // Pieza 7: y si cerró en modo plan, que es de donde se pliega el
              // estado del turno siguiente.
              transcript: visto
                ? transcriptForRow(visto)
                : // LOTE 7-8: sin nada visto, la foto del estado si el turno lo
                  // cambió —lo plegado es de ANTES de la puerta del dueño—; si no,
                  // NULL como siempre. `goalActual` sólo se reasigna en una
                  // transición (ronda o `commit`).
                  stateOnlyTranscript({
                    folded: { planMode: planPlegado, goal: goalPlegado },
                    now: { planMode: planActivo, goal: goalActual },
                  }),
            }, charlaDelTurno);
            rowWritten = true;
          } catch (err) {
            console.warn("[agent] no se pudo registrar el turno", err);
          }
          // Pedido desde un hilo del código: Len contesta EN EL HILO con lo que
          // dijo al cerrar (y el hilo enlaza al turno del chat).
          if (hiloDelTurno) {
            await respuestaDeLen({ projectId, hiloId: hiloDelTurno.hiloId, texto: registro.texto, filaId }).catch((err: unknown) =>
              console.warn("[agent] no se pudo contestar en el hilo", err),
            );
          }
          // Pedido por correo: Len contesta POR CORREO con lo que dijo al cerrar.
          if (correoDelTurno) {
            await correoDelTurno.onReply(registro.texto, registro.tarjetas).catch((err: unknown) =>
              console.warn("[agent] no se pudo contestar por correo", err),
            );
          }
          // Written on Telegram: the assistant answers there.
          if (opts.telegram) {
            await opts.telegram.onReply(registro.texto, registro.tarjetas).catch((err: unknown) =>
              console.warn("[agent] no se pudo contestar por Telegram", err),
            );
          }
          // A scheduled task: its email (with the files Len presented) goes to whoever created it.
          if (programadaDelTurno) {
            await programadaDelTurno.onReply(registro.texto, registro.tarjetas, registro.finalText).catch((err: unknown) =>
              console.warn("[agent] no se pudo entregar la tarea programada", err),
            );
          }
          // THE AGENT'S NOTE TO ITS PERSON (decision 12 of «Len y el agente conversan»): nobody watches the turn Len's
          // message woke, so what it ended saying for its person goes to them — by email in its name, and by the push
          // an unattended turn sends — as its scheduled task's result does. Only its CLOSING, what it wrote after its last
          // tool call (ruling R6-1): «I'll answer Len…» before a message_len call is narration, and one that only answered
          // Len leaves its closing empty and bothers no one. Not when someone stopped it on purpose.
          if (lenMessage && asistente && !canceladoAProposito) {
            const nota = registro.afterLastStep.trim();
            if (nota) {
              await emailAgentNote({
                personId: asistente.personId,
                agent: { name: asistente.name, slug: asistente.slug },
                projectTitle: lenMessage.projectTitle,
                text: nota,
                locale: typeof body?.idioma === "string" ? body.idioma.slice(0, 10) : "en",
              }).catch((err: unknown) => console.warn("[agent-messages] the agent's note couldn't be emailed", err));
              try {
                const { scheduleNotification } = await import("@/lib/notifications/dispatch");
                await scheduleNotification(
                  avisoDelTurno({ projectId, userId, texto: nota, tarjetas: registro.tarjetas, asistente: { id: asistente.id, name: asistente.name, slug: asistente.slug } }),
                  `len-turno:${filaId}`,
                );
              } catch (err) {
                console.warn("[agent-messages] the agent's note couldn't be pushed", err);
              }
            }
          }
        } else {
          if (filaAbierta) {
            try {
              await quitarFilaDelTurno(proyectoDelChat, filaId);
            } catch (err) {
              console.warn("[agent] no se pudo quitar la fila vacía del turno", err);
            }
          }
          // Her opening was claimed and this turn wrote nothing (no credits, the provider down before answering): her
          // conversation is still empty, so she opens next time.
          if (aperturaReclamada && asistente) {
            await releaseOpening(asistente.id).catch((err: unknown) => console.warn("[agent] couldn't give back an agent's opening", err));
          }
        }
        // What waited and this turn claimed: kept as read only if the model got it AND the row it is marked read by
        // exists; otherwise it waits for the recipient's next turn.
        if (rideAlong && (!rowWritten || !rideAlongHanded)) {
          await giveBackRideAlong(rideAlong.ids).catch((err: unknown) => console.warn("[agent-messages] what waited couldn't be given back", err));
        }
        if (peerRideAlong && (!rowWritten || !peerRideAlongHanded)) {
          await giveBackPeerRideAlong(peerRideAlong.ids).catch((err: unknown) => console.warn("[chat-peer] what waited couldn't be given back", err));
        }
      };
      let closingRow: Promise<void> | null = null;
      const cerrarFila = (): Promise<void> => (closingRow ??= closeRowOnce());
      // Y SI EL PROCESO SE VA (un deploy): antes del `process.exit` de Next, el
      // turno escribe lo que lleva (lib/agent/exit-flush.ts) — su cierre si ya
      // cerraba, si no la fila con lo visto — y sus filas de la capa 0; y su caja
      // se cierra como al acabar, pero sin guardar lo pendiente (se queda en la
      // caja, para el turno siguiente): se pausa, se suelta y se cobra hasta ahora.
      let closingTerminal: Promise<unknown> | null = null;
      const stopFlushOnExit = flushOnExit(async () => {
        closingTerminal ??= cerrarTerminalDeLaSesion(agentSession).catch(() => undefined);
        // If the process exits before `closeRowOnce` runs and what waited was claimed but never handed to the model (or
        // the row never opened), give it back now so it doesn't stay marked read on a row whose transcript lacks it.
        const unclaimed = !closingRow && rideAlong && (!filaAbierta || !rideAlongHanded) ? rideAlong.ids : null;
        if (unclaimed) rideAlong = null;
        const unclaimedPeer = !closingRow && peerRideAlong && (!filaAbierta || !peerRideAlongHanded) ? peerRideAlong.ids : null;
        if (unclaimedPeer) peerRideAlong = null;
        await Promise.all([
          closingRow ?? avance.flush(),
          stepRecorder?.flush(),
          closingTerminal,
          unclaimed ? giveBackRideAlong(unclaimed).catch(() => undefined) : undefined,
          unclaimedPeer ? giveBackPeerRideAlong(unclaimedPeer).catch(() => undefined) : undefined,
        ]);
      });
      // EL GRABADOR DE TURNOS. Apagado salvo que `OPENLEN_AGENT_RECORD_DIR`
      // diga dónde escribir — OPT-IN de verdad, porque el fixture lleva dentro
      // el HTML de la página y el mensaje del usuario. Sin la variable no se
      // construye nada y el turno sale byte a byte como antes.
      //
      // PARA QUÉ. De un turno roto en producción hoy quedan DOS líneas de
      // consola con el recuento de tokens: ni lo que se envió, ni lo que
      // contestó el modelo. El reproductor ya existía —`scripted` en
      // loop.test.ts ejecuta el `runAgentLoop` REAL sin llamar a nadie—; lo que
      // faltaba era capturar un turno de VERDAD para dárselo.
      //
      // Vive FUERA del try porque quien lo vuelca es el `finally`: el turno que
      // revienta es precisamente el que hay que poder volver a correr.
      // PRIMERO DE TODO, antes incluso de comprobar creditos: si el turno se
      // muere por cualquier motivo, el taller ya sabe a que id iba y puede
      // cerrar su caja de texto sin quedarse esperando.
      // `abortar` es la única forma de parar el turno desde fuera: la usa
      // `POST /api/agent/cancelar` (el ■ del panel y el plazo de Len-Bench).
      // A nombre de QUIEN lo pidió: el ■, las respuestas y la reconexión son suyas.
      abrirTurno(turnoId, quien, Date.now(), {
        abortar: () => {
          canceladoAProposito = true;
          upstreamAbort.abort();
        },
        filaId,
        // Pieza 8: quitar el encargo espera a que no corra ningún turno aquí.
        projectId,
        conversation: charlaDelTurno,
        // An agent's session is read-only: another chat of the page isn't told it writes.
        writes: !asistente,
      });
      if (estadosVisuales.length > 0) setVisualStates(turnoId, estadosVisuales);
      emit("turno", { turnoId, conversationId: charlaDelTurno });

      const dirGrabacion = directorioDeGrabacion();
      const grabadora = dirGrabacion ? creaGrabadora(messages) : null;
      // El aviso de lo que cambió en el turno; se arma con la foto del principio, abajo.
      let emitirCambios = async (): Promise<void> => {};
      /** The turn's undo is written: a subagent that ends after this adds its own changes to it (`addChangesToTurn`). */
      let cambiosCerrados = false;

      try {
        if (pideLenGratis) {
          const start = await beginFreeTurn({ personId: quien, turnId: turnoId, ip: req.ip ?? null, follows: opts.round !== undefined });
          if (!start.ok) {
            emit("error", { message: "The free Len can't start this turn.", code: start.reason satisfies AgentErrorCode, backAt: start.backAt?.toISOString() ?? null });
            close();
            return;
          }
          freeTurn = start.turn;
          const free = start.turn;
          agentSession.chargeBox = async (o) => {
            await free.charge(sandboxCenticredits(o.seconds), sandboxLedgerEntry(o));
            return 0;
          };
        }
        const creditState = await getCreditState(userId);
        if (!freeTurn && creditState.balance < 1) {
          const code: AgentErrorCode = "no_credits";
          emit("error", {
            message: noCreditsMessage(creditState, "existing"),
            code,
            refillsAt: creditState.refillsAt?.toISOString() ?? null,
          });
          close();
          return;
        }
        // LEN 2.1 · EL TECHO DE DINERO DEL TURNO: el del plan o el saldo, lo que
        // sea menos (`techoDelTurno`). El bucle lo pregunta antes de cada
        // llamada al modelo; al pasarlo, cierra contando lo hecho.
        let techo = freeTurn ? FREE_TURN_CENTICREDITS : techoDelTurno(creditState);
        // Un miembro, además, con lo que le queda al proyecto este mes.
        if (miembro && !freeTurn) {
          const margen = await margenDeMiembros(projectId);
          if (margen != null) techo = Math.min(techo, margen);
        }
        // «Crear» on a tool card: what one creation may spend (`OPENLEN_TOOL_CREATION_CAP`), never above the plan's.
        if (programadaDelTurno?.ceilingCentis !== undefined) techo = Math.min(techo, programadaDelTurno.ceilingCentis);
        // LEN'S SUBAGENTS: what they spend counts against this same cap, also after this turn closes.
        let lenSpent = 0;
        const spend = createTurnSpend(techo, () => lenSpent);
        // LOS CAMBIOS DEL TURNO, la foto del principio (`cambios-del-turno.ts`,
        // la forma de DeepSeek): los ficheros del proyecto ANTES de que Len
        // escriba nada. Se saca a la vez que la fila y la primera llamada al
        // modelo, y las herramientas la esperan (`runTool`, abajo): así no
        // retrasa el turno y nunca llega tarde. Si falla, no hay tarjeta.
        const fotoAntes = cargarFicherosDeLaTerminal(agentSession, deps).catch((err: unknown) => {
          console.warn("[agent] no se pudo sacar la foto de los ficheros al empezar", err);
          return null;
        });
        // Y la de AHORA, comparada con aquélla: el evento `cambios` va antes del
        // `done`, sólo con lo que cambió. Nunca tumba el cierre del turno.
        emitirCambios = async () => {
          try {
            // LA TERMINAL REAL: lo que la caja dejó sin guardar (segundo plano) entra ANTES de la
            // foto de después, para que sea de este turno y de su «Deshacer».
            await settleSessionTerminal(agentSession, deps).catch((err: unknown) => {
              console.warn("[agent] no se pudo guardar lo pendiente de la caja", err);
            });
            const antes = await fotoAntes;
            if (!antes) return;
            const despues = await cargarFicherosDeLaTerminal(agentSession, deps);
            const ficheros = cambiosEntreFotos(antes, despues);
            if (ficheros.length > 0) emit("cambios", { ficheros });
            // F2 DE LAS APPS WEB · DESHACER EL TURNO ENTERO (spec local
            // 2026-10-07-apps, H7): las MISMAS dos fotos, guardadas con su
            // contenido, para que «Deshacer» devuelva páginas y ficheros de una
            // vez y se niegue si el dueño tocó después lo mismo
            // (`lib/projects/deshacer-turno.ts`). Fail-soft: sin esto no hay
            // Deshacer de servidor, y el chat usa el de siempre.
            // Not in a Len Watch worktree: its row lives in the parent's chat and the draft wasn't touched.
            if (proyectoDelChat === projectId) try {
              // Con LA FORMA (`RUTA_FORMA`): `data.app` y los títulos de las
              // páginas, para que deshacer una conversión en app la deshaga
              // entera. La de antes, de la fila con la que empezó el turno.
              const alAcabar = await deps.loadProject(projectId, userId).catch(() => null);
              const [fotoA, fotoD] = alAcabar ? [conForma(antes, project.data), conForma(despues, alAcabar.data)] : [antes, despues];
              if (await guardarCambiosDelTurno(projectId, filaId, cambiosDelTurnoParaDeshacer(fotoA, fotoD))) {
                emit("deshacible", { turnId: filaId });
              }
            } catch (err) {
              console.warn("[agent] no se pudieron guardar los cambios del turno para deshacerlo", err);
            }
          } catch (err) {
            console.warn("[agent] no se pudieron calcular los cambios del turno", err);
          } finally {
            cambiosCerrados = true;
          }
        };
        // La fila, abierta: desde aquí el turno se puede volver a mirar.
        try {
          await abrirFilaDelTurno(proyectoDelChat, {
            id: filaId,
            userText: prompt,
            page: pageSlug,
            attachedImage: photosForRow(attachedImages),
            ...(attachedFiles.length > 0 ? { attachedFiles } : {}),
            autorId: miembro ? quien : null,
            ...(hiloDelTurno
              ? { origen: { hiloId: hiloDelTurno.hiloId, ruta: hiloDelTurno.ruta, linea: hiloDelTurno.linea } }
              : programadaDelTurno
                ? { origen: programadaDelTurno.origin }
                : opts.telegram
                  ? { origen: { kind: "telegram" as const } }
                  : {}),
          }, charlaDelTurno);
          filaAbierta = true;
          await touchChat(charlaDelTurno, loEscribioUnaPersona ? "person" : "server", {
            ...(loEscribioUnaPersona ? { mode: pideLenGratis ? "free" : mode === "len" ? null : mode } : {}),
            ...(isChildChat ? { working: true } : {}),
          }).catch(() => {});
          // EL CHAT DEL EQUIPO: «@Len y @Eli …» es un turno que además avisa a
          // Eli y le deja la mención sin ver. Fail-soft: el turno sigue. Desde
          // un hilo del código no: el hilo ya avisó a los suyos (`avisarMenciones`).
          if (compartido && !hiloDelTurno) {
            const mencionados = mencionesValidas(mencionesDe(prompt, genteDelProyecto).personas, genteDelProyecto, quien);
            if (mencionados.length > 0) {
              await apuntarMencionesDelTurno({ projectId, filaId, mencionados }).catch((err) =>
                console.warn("[agent] no se pudieron apuntar las menciones", err),
              );
              const nombre = genteDelProyecto.find((p) => p.userId === quien)?.nombre ?? "";
              const idioma = typeof body?.idioma === "string" ? body.idioma.slice(0, 10) : null;
              void import("@/lib/notifications/dispatch")
                .then(({ scheduleNotification }) =>
                  Promise.all(
                    mencionados.map((recipientUserId) =>
                      // Como Slack: espera un minuto (si lo ve antes, nada) y las
                      // seguidas se juntan en un aviso (`mencion-chat:`).
                      scheduleNotification(
                        { type: "mencion", donde: "chat", projectId, recipientUserId, quien: nombre, preview: prompt.slice(0, 200), idioma },
                        `mencion-chat:${projectId}:${recipientUserId}`,
                        { retrasoMs: 60_000 },
                      ),
                    ),
                  ),
                )
                .catch((err) => console.warn("[agent] no se pudo avisar de la mención", err));
            }
          }
        } catch (err) {
          console.warn("[agent] no se pudo abrir la fila del turno", err);
        }
        // PIEZA 3 DE LEN 2.5 · QUIEN CONTESTA LAS PREGUNTAS DENTRO DEL TURNO.
        // Sólo si el cliente lo pidió (el chat): la pregunta sale al chat con
        // sus opciones (`question`) y `ask_user_question` espera la respuesta
        // en el almacén del turno (`POST /api/agent/responder`). El evento
        // re-arma el reloj de silencio, y la espera (120 s) queda por debajo de
        // él (180 s). El ■ la suelta.
        // PIEZA 7 · el modo plan, para las dos herramientas que lo cambian. Cada
        // cambio se le dice al chat (`plan`), que mueve su ficha.
        const planMode = {
          active: () => planActivo,
          set: (activo: boolean) => {
            if (activo === planActivo) return;
            planActivo = activo;
            emit("plan", { active: activo });
          },
        };
        // El modo con el que empieza el turno (y `plan` otra vez a cada cambio):
        // la ficha del chat sigue al servidor, no a su copia. Aquí y no junto a
        // `turno`: un turno que la puerta de créditos para no llega a empezar.
        emit("plan", { active: planActivo });
        // PIEZA 8 · EL ENCARGO, ahora que el turno empieza de verdad: se arma lo
        // que la puerta del dueño o el conductor dejaron listo, y se le dice al
        // chat con qué encargo empieza (sólo si hay uno: sin él, nada cambia).
        if (goalActual && goalArmado) armGoal(projectId, goalActual.id);
        if (goalActual) emit("goal", { goal: goalActual, activation: goalArmado ? "armed" : "disarmed" });
        const goal: NonNullable<AgentDeps["goal"]> = {
          get: () => goalActual,
          activation: () => (goalArmado ? "armed" : "disarmed"),
          commit: (next, activation) => {
            goalActual = next;
            goalArmado = next !== null && activation === "armed";
            if (goalArmado && next) armGoal(projectId, next.id);
            else disarmGoal(projectId);
            emit("goal", { goal: next, activation: goalArmado ? "armed" : "disarmed" });
          },
          // De quién es el turno, como `authority.ts` de DeepSeek: una corrección
          // del dueño a media ronda es entrada humana directa (un `steer`).
          authority: () =>
            rondaDelTurno && correcciones.length === 0 ? { kind: "goal-round", ...rondaDelTurno } : { kind: "direct-human" },
          newId: () => `goal-${randomUUID()}`,
        };
        // A `bash` command running inside its own timeout (up to 10 min) is work: it keeps the silence watchdog
        // armed instead of tripping it (Len 3.0 trial F, 21/10: `sleep 180` waiting for a render cut the turn).
        const stillWorking = reloj.vivo;
        // A tool that waits (inspect_deliverable's wait_ms) stops waiting when the turn is stopped.
        const turnSignal = upstreamAbort.signal;
        // SCHEDULED TASKS (spec local 2026-10-29-tareas-programadas): the project's, paid by its owner; with event
        // tasks on (spec local 2026-11-03-len-que-avisa), the same four tools reach them too.
        const ownerId = userId;
        const scheduledTasks: ScheduledTasksDeps | undefined = scheduleEnabled()
          ? {
              ownerPlan: () => getUserPlan(ownerId),
              create: createTask,
              list: listTasks,
              update: updateTask,
              remove: deleteTask,
              now: () => Date.now(),
              ...(eventTasksEnabled() ? { events: eventTasksToolDeps } : {}),
            }
          : undefined;
        // LEN'S SUBAGENTS: the launcher of this turn's children, with what the turn has and the real world (`RunnerIO`).
        const subagentIo: RunnerIO = {
          brain: (childTools, runId, signal, effort, childMode) => {
            const recorder =
              process.env.OPENLEN_STEP_TELEMETRY === "0"
                ? null
                : createStepRecorder({ projectId, turnId: turnIdDelCliente ?? turnoId, hasHistory: false, store: stepStore(), log: console.warn, subagentId: runId, mode: childMode });
            const b = createAgentBrain({
              ...(recorder ? { onCall: recorder.onCall } : {}),
              tools: childTools,
              requestId: projectId,
              signal,
              esfuerzoDelTurno: effort ?? esfuerzoDelTurno,
              esfuerzoDelUsuario,
              mode: childMode,
              // The provider Len is on now: its cache holds his prefix (a fork's whole request).
              preferredProvider: brain.lastProvider(),
            });
            return {
              openStream: b.openStream,
              closeOut: b.closeOut,
              modelId: b.modelId,
              lastProvider: () => b.lastProvider(),
              creditRate: () => b.creditRate(),
            };
          },
          runTool: runToolWithAgentTypes,
          store: { createRun, saveProgress, settleRun, reopenRun, runsOfCurrentConversation, runOfCurrentConversation, setWorktree, setWorktreeOutcome },
          addWorktree: (o) => addAgentWorktree({ ...o, register: w => setWorktree(o.runId, w) }),
          finishWorktree: ({ w, description, session }) => finishAgentWorktree({
            parentId: session.projectId, ownerId: session.userId, w, description,
            save: (changes, draft) => saveWorktreeIntoDraft(session, deps, changes, draft),
          }),
          charge: async (c) => {
            await chargeCredits(c.ownerId, c.centicredits, {
              surface: "subagent",
              outcome: "ok",
              projectId: c.projectId,
              actorId: c.actorId,
              refId: c.refId,
              listCenticredits: c.listCenticredits,
              uses: c.uses,
            });
            if (c.actorId) await sumarGasto(c.projectId, c.actorId, c.centicredits);
            return c.centicredits;
          },
          // The box opens with the child's first command, under its own holder (`terminalHolderId`).
          openTerminal: async () => {},
          closeTerminal: (session) => cerrarTerminalDeLaSesion(session, deps),
          closeBrowser: (session) => closeBrowserTab(session.browserTab),
          // Len is busy with THIS chat: a turn of another chat doesn't carry this chat's notices.
          turnAlive: () => hayTurnoVivoEnElChat(charlaDelTurno),
          launchNoticeTurn,
          turnStillOpen: () => !cambiosCerrados,
          snapshot: (session) => cargarFicherosDeLaTerminal(session, deps),
          addTurnChanges: async (pid, rowId, before, after) => {
            await addChangesToTurn(pid, rowId, cambiosDelTurnoParaDeshacer(before, after));
          },
          // The child's own mode: Len Spark inside a Len turn compacts as Len Spark.
          loopExtras: (session) => ({ compaction: { policy: compactionPolicyFor(session.mode ?? mode), firstIndex: 2 }, lateDiagnostics: () => takeTypesAndLint(session) }),
          flushOnExit,
          now: Date.now,
          newId: randomUUID,
          stopDeviceRun: async (id) => (await import("@/lib/agent/local-team/store")).requestStop(id),
          log: console.warn,
        };
        // Even with no artifact yet: one Len, an agent, or a non-worktree subagent publishes in this turn is followed from then on (`artifactWatch.add`).
        if (vigilaHerramientas && !compactCommand) {
          toolWatch = watchLenArtifactChanges(herramientasDelAgente, undefined, {
            since: cambiosLeidosEn,
            personChangedCollections: async (toolId, since) => (await import("@/lib/len-artifacts/store")).personChangedCollections(toolId, since),
          });
          agentSession.artifactWatch = toolWatch;
        }
        // What the person's computer did and Len hasn't heard: queued before his first call, team or not.
        if (subagentsOn && localTeamPossible(process.env)) {
          const { queueOwed } = await import("@/lib/agent/local-team/deliver");
          await queueOwed(projectId, charlaDelTurno, noticeKey, opts.scheduled?.origin.kind === "subagents" ? opts.scheduled.origin.ids : []);
        }
        const deviceStore = teamDelTurno ? await import("@/lib/agent/local-team/store") : null;
        // The free Len has no helpers: `subagent` answers that it isn't available, and its declaration stays (the cache).
        const subagents = subagentsOn && !freeTurn
          ? createSubagentLauncher(
              {
                projectId,
                ownerId: userId,
                userId,
                personId: quien,
                get agentTypes() { return agentTypes; },
                refreshAgentTypes,
                turnId: turnoId,
                chatRowId: filaId,
                noticeKey,
                mode,
                app: appDelTurno,
                // What it is when the child starts: Len may leave plan mode mid-turn.
                get planMode() {
                  return planActivo;
                },
                turnArgs: argsDelTurno,
                ...(palabrasDeLaPersona !== undefined ? { originalTask: palabrasDeLaPersona } : {}),
                lenSystemPrompt: built.systemPrompt,
                // What a fork inherits: the request up to the person's message (Len's system prompt and the
                // completed turns), copied before the loop appends the turn in flight — and without this turn's
                // plan-mode notice, spliced in just before that message.
                forkSeed: messages.slice(0, planDelTurno.notice ? -2 : -1),
                declarations: tools,
                ...(sparkSubagents ? { spark: { declarations: mode === "dynamis" ? toolsOfMode("mini") : tools } } : {}),
                // A child's page checks open their own browser: the turn's pool closes with the turn, and one
                // reopened after that would never be closed.
                deps: { ...deps, observarPagina: (input: Parameters<typeof observarPagina>[0]) => observarPagina(input) },
                sessionBase: {
                  skills: agentSession.skills,
                  attachments: agentSession.attachments,
                  ...(agentSession.uiLocale ? { uiLocale: agentSession.uiLocale } : {}),
                  zonaHoraria: agentSession.zonaHoraria,
                  ownerEmail,
                  // A child shares the turn's box, which follows the owner's plan.
                  ownerPaid,
                  // A child in a tool project installs and opens the installed tool, as Len does.
                  ...(toolDelTurno ? { tool: true } : {}),
                  ...(gameDelTurno ? { game: true } : {}),
                  // A child in a theme project installs it as Len does (publish).
                  ...(themeDelTurno ? { theme: true } : {}),
                  // A child of Len's turn an agent's message woke, with none of the owner's words, has no owner in it
                  // either: it keeps the connectors' resource tools, and they are refused for it (final review I2, 2b).
                  ...(agentSession.wokenByAgent ? { wokenByAgent: true as const } : {}),
                  ...(agentSession.wokenByPeer ? { wokenByPeer: true as const } : {}),
                  // A child of Len's turn in the person's space stays bound by the space rule (no Len artifacts there).
                  ...(agentSession.space ? { space: true as const } : {}),
                  // A non-worktree child publishing a new artifact mid-turn registers it on the parent turn's watcher.
                  ...(agentSession.artifactWatch ? { artifactWatch: agentSession.artifactWatch } : {}),
                },
                spend,
                // Straight to the channel: a child's step is not this turn's sign of life.
                emit: (ev) => channel.emit("subagent", ev),
                isMember: miembro,
                ...(teamDelTurno && deviceStore
                  ? {
                      device: createDeviceLauncher(
                        {
                          projectId,
                          chatRowId: filaId,
                          turnId: turnoId,
                          personId: quien,
                          launch: {
                            team: teamDelTurno,
                            conversationId: charlaDelTurno,
                            ...(typeof body?.mode === "string" ? { mode: body.mode } : {}),
                            effort: esfuerzoDelTurno,
                            locale: typeof body?.idioma === "string" ? body.idioma.slice(0, 10) : "en",
                            timeZone: zonaConocida ?? "",
                          },
                          // What others brought to this turn counts too: messages of agents that talk with visitors.
                          foreign: async () => readStrangers || rideAlong !== null || peerRideAlong !== null || (await deviceStore.chatHasForeignText(projectId, charlaDelTurno, quien)),
                        },
                        { store: deviceStore, newId: randomUUID },
                      ),
                    }
                  : {}),
              },
              subagentIo,
            )
          : undefined;
        const depsDelTurno = answersQuestions
          ? {
              ...deps,
              planMode,
              goal,
              scheduledTasks,
              stillWorking,
              turnSignal,
              ...(subagents ? { subagents } : {}),
              askUser: async (questions: UserQuestion[]) => {
                emit("question", { questions });
                return esperarRespuesta(turnoId, { timeoutMs: ASK_USER_TIMEOUT_MS, signal: upstreamAbort.signal, preguntas: questions });
              },
            }
          : { ...deps, planMode, goal, scheduledTasks, stillWorking, turnSignal, ...(subagents ? { subagents } : {}) };
        // «CREAR» ON A TOOL CARD (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): the host turn calls no
        // model. It launches the `creator` child for the card — DeepSeek's `delivery: "caller"` and `{ ready }` schema,
        // whose settlement the card's code installs — and closes, charging nothing (`sinCobro: "host"`); the child
        // spends within this turn's cap and outlives it.
        const creacionDelTurno = programadaDelTurno && isToolCreationOrigin(programadaDelTurno.origin) ? programadaDelTurno.origin : null;
        // The turn starts: the cards' status read above is now Len's.
        if (tarjetasCambiadas.length > 0) {
          void import("@/lib/tools/cards/store")
            .then((s) => s.markDelivered(tarjetasCambiadas.map((c) => c.id), tarjetasLeidasEn))
            .catch((err: unknown) => console.warn("[agent] couldn't mark the cards' status delivered", err));
        }
        const hostToolCreation = async (o: ToolCreationOrigin): Promise<AgentLoopResult> => {
          const creation = await import("@/lib/tools/cards/creation");
          const { text, runId } = await creation.hostTheCreator(
            { cardId: o.cardId, framing: programadaDelTurno?.framing ?? "", locale: agentSession.uiLocale ?? "en", launcher: subagents, hostRowId: filaId },
            await creation.realCreationDeps(),
          );
          // The creator's step, as a `subagent` call leaves it: its card shows under this row, live and on reload.
          const pasos = runId
            ? [
                { type: "action" as const, tool: "subagent", status: "running" as const, summary: o.title },
                { type: "action" as const, tool: "subagent", status: "done" as const, summary: o.title, subagent: { id: runId, preset: "creator" } },
              ]
            : [];
          for (const ev of [...pasos, { type: "text" as const, text }]) {
            registro.observar(ev);
            avance.tocar();
            emit(ev.type, ev);
          }
          return {
            finalText: text,
            transcripcion: [{ role: "assistant", content: text }],
            usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0 },
            turns: 0,
            toolCalls: 0,
            terminalError: false,
            topeAlcanzado: null,
            errorCode: null,
            mutoDurable: false,
            aplicado: [],
            rechazos: [],
            sinCobro: "host",
          };
        };
        // WHAT WAITED FROM LEN rides with the agent's turn its person started (decision 9 of «Len y el agente conversan»):
        // held messages never wake anyone, so this turn claims everything unread for it (held, pending or delivering) — now
        // that it really starts, past the credit gate — and the agent reads it before its first call, after how its ask_len
        // requests ended. A turn the server started has none to take (Len's message woke it and its own start claimed them;
        // a scheduled task is not its person). Fail-soft: a mailbox that can't be read leaves them waiting.
        if (asistente && !programadaDelTurno && !compactCommand) {
          rideAlong = await claimRideAlongForAgent(asistente.id, filaId, new Date()).catch((err: unknown) => {
            console.warn("[agent-messages] what waited from Len couldn't be claimed", err);
            return null;
          });
        }
        // And WHAT WAITED FOR LEN in this project (same decision): what the agents wrote to him that is still unread
        // (held, pending or delivering) rides with the next turn a PERSON starts here — not one the server started (an
        // agent's request or message claimed its own when it started, lib/assistants/messages/wake.ts; a scheduled task,
        // Len Watch or a goal round has no person) —, read before his first call after his subagents' notices. With agents
        // off, they keep waiting; and in a MEMBER's turn too (ruling R5-1): what the owner's agent wrote may carry the
        // owner's data, so it waits for the owner's own turn or for a turn a message wakes, which run as the owner.
        if (!asistente && !miembro && !programadaDelTurno && !opts.round && !compactCommand && assistantsEnabled()) {
          rideAlong = await claimRideAlongForLen(projectId, filaId, new Date(), new Map(relatedAgents.map((a) => [a.id, a.name] as const))).catch((err: unknown) => {
            console.warn("[agent-messages] what waited for Len couldn't be claimed", err);
            return null;
          });
        }
        // Paso 2b: held cross-session peer messages waiting for this chat ride along on the next person turn.
        if (!programadaDelTurno && !opts.round && !compactCommand && !creacionDelTurno) {
          peerRideAlong = await claimPeerRideAlong(charlaDelTurno, filaId, new Date()).catch((err: unknown) => {
            console.warn("[chat-peer] what waited for this chat couldn't be claimed", err);
            return null;
          });
        }
        // THE IDLE SUMMARY: what this turn is given, before the loop adds to it. With the turn's own transcript
        // behind, it is the request the provider will have cached when the turn ends (pinned in loop.test.ts).
        const messagesBeforeLoop = [...messages];
        messagesBeforeLoopForSideQuestion = messagesBeforeLoop;
        if (!creacionDelTurno && proyectoDelChat === projectId) {
          setLiveSideQuestionSnapshot(charlaDelTurno, {
            projectId,
            speakerId: quien,
            brain: { tools, requestId: projectId, esfuerzoDelTurno, esfuerzoDelUsuario, mode },
            getMessagesBeforeLoop: () => messagesBeforeLoop,
            getLiveTranscript: () => readLiveTranscript?.() ?? [],
            getPlanActive: () => planActivo,
            getProvider: () => brain.lastProvider(),
          });
        }
        const result = creacionDelTurno
          ? await hostToolCreation(creacionDelTurno)
          : await runAgentLoop({
          messages,
          cachedMessages: conversationInCache ? messages.length - 1 : 0,
          tools,
          // The person's own assistant cannot write: the loop does not tell it to stop reading and edit.
          ...(asistente ? { readOnly: true as const } : {}),
          ...(stepRecorder ? { onStepTools: stepRecorder.onStepTools } : {}),
          // Lo que lleva visto, para la fila en curso (ver `readLiveTranscript`).
          liveTranscript: (read) => {
            readLiveTranscript = read;
          },
          // La página a medias de un `Write` que aún no dijo su ruta se pinta
          // en la que el turno tiene abierta (`lib/agent/write-preview.ts`).
          activePage: () => agentSession.page,
          // UNA APP (plan 03): los tipos y el lint que llegaron tras escribir,
          // antes de cada llamada al modelo, como el LSP de Claude Code.
          lateDiagnostics: () => takeTypesAndLint(agentSession),
          // LA TERMINAL REAL: lo que terminó en el segundo plano de la caja, antes de cada llamada.
          // Only this turn's jobs: the box may be shared with subagents (spec local 2026-11-01-subagentes-de-len).
          lateNotices: async () => (agentSession.terminal instanceof TurnSandbox ? agentSession.terminal.finishedBackground(holderOf(agentSession)) : []),
          // THE PERSON'S OWN ASSISTANT: how its ask_len requests ended, each as its own user message before its next
          // call, as DeepSeek's settlement notices; marked heard once handed (DeepSeek's «marked delivered once»), and kept a
          // week for the phone's card (spec local 2026-11-16-movil-es-tu-asistente, §5.8.5).
          ...(asistente
            ? {
                takeAgentNotices: () => {
                  const handed = avisosDelAsistente.splice(0);
                  if (handed.length > 0) {
                    void markAssistantNoticesHeard(asistente.id, handed.map((n) => n.id), new Date()).catch((err: unknown) => console.warn("[assistants] heard notices weren't marked", err));
                  }
                  // And what waited from Len (claimed above), once: its own user message, framed per project.
                  const fromLen = rideAlong && !rideAlongHanded ? [rideAlong.framing] : [];
                  if (fromLen.length > 0) rideAlongHanded = true;
                  const fromPeers = peerRideAlong && !peerRideAlongHanded ? [peerRideAlong.framing] : [];
                  if (fromPeers.length > 0) peerRideAlongHanded = true;
                  const fromTools = toolWatch?.take() ?? [];
                  return [...handed.map(noticeText), ...fromLen, ...fromPeers, ...fromTools];
                },
              }
            : {}),
          ...(subagentsOn || (!asistente && (rideAlong || peerRideAlong || toolWatch))
            ? {
                // LEN'S SUBAGENTS: their notices, before each call and before closing; a settlement is marked
                // delivered once, a child's message never (a restart must still tell how its run ended).
                // And what waited for Len from the project's agents (claimed above), once, after them: its own user
                // message, each agent framed apart — so he still has it in the next turn. Plus mid-turn person edits
                // in Len's project artifacts. Without any of them, no hook.
                takeAgentNotices: () => {
                  const fromChildren = subagentsOn
                    ? takeNotices(noticeKey).map((n) => {
                        if (!n.message) void markNoticeDelivered(n.id).catch(() => false);
                        return n.text;
                      })
                    : [];
                  const fromAgents = rideAlong && !rideAlongHanded ? [rideAlong.framing] : [];
                  if (fromAgents.length > 0) rideAlongHanded = true;
                  const fromPeers = peerRideAlong && !peerRideAlongHanded ? [peerRideAlong.framing] : [];
                  if (fromPeers.length > 0) peerRideAlongHanded = true;
                  const fromArtifacts = toolWatch?.take() ?? [];
                  return [...fromChildren, ...fromAgents, ...fromPeers, ...fromArtifacts];
                },
                // A turn nobody watches waits for its children before closing (DeepSeek's headless hosts). Waiting
                // is work: the silence watchdog is kept from firing meanwhile. Not the notices' own turn: it has
                // nobody to answer, and in the chat nobody waits (the next notice brings its own turn).
                ...(subagentsOn && (hiloDelTurno || correoDelTurno || (programadaDelTurno && programadaDelTurno.origin.kind !== "subagents"))
                  ? {
                      awaitAgentNotices: async () => {
                        if (liveCount(projectId) === 0) return false;
                        const keepAlive = setInterval(reloj.vivo, 30_000);
                        try {
                          return (await waitForNoticeOrIdle(projectId, upstreamAbort.signal, noticeKey)) === "notice";
                        } finally {
                          clearInterval(keepAlive);
                        }
                      },
                    }
                  : {}),
              }
            : {}),
          // Lo que vio Len, en el chat: las capturas de un paso, guardadas para su tarjeta.
          storeScreenshots: (images) => storeStepScreenshots(projectId, images),
          // El ■ también corta la espera entre reintentos del proveedor
          // (`lib/agent/retry-policy.ts`).
          signal: upstreamAbort.signal,
          // A11 · la charla no cabe: resumir antes de la primera llamada de trabajo.
          ...(built.compactFirst ? { compactFirst: true } : {}),
          ...(compactCommand ? { manualCompaction: compactCommand } : {}),
          // LA COMPACTACIÓN DENTRO DEL TURNO, como DeepSeek (`lib/agent/compaction/`).
          compaction: {
            policy: compactionPolicyFor(mode),
            // `buildAgentMessages` arma [sistema, manual (/AGENTS.md), …historial,
            // petición]: lo resumible empieza en el historial.
            firstIndex: 2,
            // El resultado entero de lo que se poda, en un fichero de /tmp que
            // Len lee con `cat` (`spill-policy` de DeepSeek). Sólo en una terminal
            // viva: arrancarla para esto sería cargar el sitio entero por un aviso.
            saveRecovery: async (path, text) => {
              const terminal = agentSession.terminal;
              if (!terminal?.arrancada) return false;
              await terminal.poner({ [path]: text });
              return true;
            },
            // A11 · lo que estaba leyendo vuelve tras resumir, como en Claude Code:
            // con el propio `Read` de Len (su salida de siempre, y queda leído
            // para editar). Lo que ya no existe no vuelve.
            // A11 · la marca, a la fila en cuanto existe (ver `guardarMarcaDelTurno`).
            saveMark: async (mark) => {
              marcaDelTurno = mark;
              if (filaAbierta) await guardarMarcaDelTurno(proyectoDelChat, filaId, compactionMarkForStorage(mark));
            },
            restoreFiles: async (paths) => {
              const files = [];
              for (const path of paths.slice(0, POST_COMPACT_MAX_FILES)) {
                const o = await runAgentTool(agentSession, deps, "Read", { file_path: path }).catch(() => null);
                const output = o && o.response.ok !== false && typeof o.response[CLAVE_TOOL_RESULT] === "string" ? (o.response[CLAVE_TOOL_RESULT] as string) : null;
                files.push({ path, output, tokens: output === null ? 0 : Math.ceil(output.length / CHARS_PER_TOKEN) });
              }
              return restoredFilesMessage(files);
            },
            // Y detrás, las skills que tenía cargadas, como en Claude Code. Las que
            // no caben dejan de estar cargadas: `skill` las vuelve a dar enteras.
            restoreSkills: (kept) => {
              const cargadas = [...(agentSession.loadedSkills ?? [])].flatMap((name) => agentSession.skills?.get(name) ?? []);
              const vuelta = restoredSkills(cargadas, kept);
              agentSession.loadedSkills = new Set(vuelta.loaded);
              agentSession.loadedSkillDigests = new Map([...(agentSession.loadedSkillDigests ?? [])].filter(([name]) => vuelta.loaded.includes(name)));
              return vuelta;
            },
          },
          // LA RETENCIÓN DE RESULTADOS GRANDES, como la `spill-policy` de DeepSeek
          // (`lib/agent/compaction/spill.ts`): lo que pase de 12.500 tokens llega
          // recortado y el texto entero queda en /tmp de la terminal. Aquí SÍ se
          // arranca si no lo estaba —un resultado así es justo cuando hace falta
          // poder leer el resto—, y por el camino de `bash` (un comando que no
          // hace nada), que es quien sabe montarla. Sin terminal, entero.
          spill: {
            maxInlineTokens: SPILL_MAX_INLINE_TOKENS,
            save: async (path, text) => {
              if (!terminalEncendida()) return false;
              if (!agentSession.terminal?.arrancada) await runAgentTool(agentSession, deps, NOMBRE_BASH, { command: "true" });
              const terminal = agentSession.terminal;
              if (!terminal?.arrancada) return false;
              await terminal.poner({ [path]: text });
              return true;
            },
          },
          // Con la MISMA cuenta que el cobro de abajo. Sin gasto todavía no se
          // pregunta: `creditsForUsage` tiene un suelo de 1 y un saldo mínimo
          // cerraría el turno antes de empezar.
          // Y con lo COBRABLE: lo que un respaldo no le cobra al usuario tampoco
          // le acerca el techo (spec local 2026-10-16-second-provider §3.4b).
          // And with what the children already spent (`spend`): the cap is the turn's, children included.
          excedePresupuesto: (g, perdonado) => {
            if (g.inputTokens + g.outputTokens === 0) return false;
            lenSpent = creditosCobrables(g, perdonado);
            return spend.over();
          },
          // La lista de progreso (spec local 2026-10-15): el aviso al 70 %, con
          // la MISMA cuenta; si sigue solo un encargo, y la lista heredada.
          nearBudget: (g, perdonado) =>
            g.inputTokens + g.outputTokens > 0 && creditosCobrables(g, perdonado) + spend.children() >= techo * NEAR_TURN_CAP_RATIO,
          goalContinues: () => goalArmado && goalActual?.phase === "active",
          initialTodos: listaDelTurno.initialTodos,
          // SIN `maxTurns` NI `maxToolCalls` (H1, 2026-09-25): como el bucle
          // principal de Claude Code, el turno no topa pasos. El dinero se topa
          // por MES (`CREDITS_BY_PLAN`); un cuelgue, el reloj de silencio.
          // EL RUMBO SE PUEDE CORREGIR SIN PARAR. El bucle mira esto entre
          // vueltas; lo que el usuario haya escrito entra como mensaje suyo y
          // el turno gana margen para actuar sobre ello.
          leerDireccion: () => {
            const direccion = leerDireccionConAviso(turnoId);
            // 🔴 Y EL OBJETIVO DEL TURNO SE MUEVE CON ELLA.
            //
            // `userPrompt` se fijaba una vez, con lo que venía en el cuerpo de
            // la petición, así que todo lo que pregunta «¿qué pidió el dueño?»
            // seguía leyendo la instrucción que el dueño acababa de RETIRAR.
            // Medido en vivo el 2026-09-03: corrección «brutalista no, deja el
            // diseño», el Agente obedeció, y los ojos suspendieron la página
            // por «no corresponde al estilo brutalista pedido». Se salvó
            // discutiendo con el revisor — con criterio, cuando lo que tocaba
            // aquí era el mecanismo.
            //
            // Se AÑADE, no se sustituye: la corrección casi nunca es el pedido
            // entero («cambia sólo el botón» no dice de qué página habla), y
            // los ojos necesitan las dos mitades para juzgar. El marbete dice
            // cuál manda, que es lo único que el texto suelto no puede decir.
            // Only the person's own words (`direccion.texto`) join `correcciones` / `userPrompt` — never the
            // model-only visual-states reminder (`direccion.paraElModelo`).
            if (direccion) {
              correcciones.push(direccion.texto);
              avance.tocar();
              const corregido = `${agentSession.userPrompt ?? ""}\n\n[Corrección posterior del usuario — manda sobre lo anterior] ${direccion.texto}`;
              agentSession.userPrompt = corregido;
              // La misma corrección, para quien lee el OTRO campo: `publicar`
              // mira `mensajeDelUsuario` para no reclamar un subdominio que
              // nadie pidió, y un «publícala como X» dicho a media faena
              // llegaba a esa guarda como si no se hubiera dicho.
              agentSession.mensajeDelUsuario = corregido;
            }
            return direccion;
          },
          // Paso 2b: cross-session messages from sibling chats arriving mid-turn while this chat is busy.
          leerMensajesDeChat: () => {
            const incoming = leerMensajesDeChat(turnoId);
            if (incoming.length > 0) {
              avance.tocar();
              if (agentSession.peerChats) {
                const latestHop = incoming[incoming.length - 1]!.hopChain;
                if (latestHop.length > (agentSession.peerChats.incomingHopChain?.length ?? 0)) {
                  agentSession.peerChats.incomingHopChain = [...latestHop];
                }
              }
            }
            return incoming;
          },
          // `streamWithRetry` es de la época de Gemini: reabre el stream sólo si
          // `brain.openStream` LANZA antes del primer evento. El cliente de
          // Fireworks no lanza —un 429, un 5xx, una red caída o un corte a
          // medias llegan como un `done` de error con su código—, así que los
          // reintentos de verdad, también a mitad de stream, los hace el BUCLE
          // (`lib/agent/retry-policy.ts`, como DeepSeek). Cada evento del modelo
          // rearma el reloj de silencio.
          openStream: (msgs, streamOpts) => {
            // Pieza 7: el prompt del modo plan, con el estado de AHORA. Lo añade el bucle a su conversación
            // cuando el modo cambia (`systemUpdate`); con la palanca apagada, entra y sale del mensaje 0 aquí.
            const conModo = planEnElHistorial ? msgs : withPlanSection(msgs, planActivo);
            const s = conSenales(
              streamWithRetry(() => (streamOpts ? brain.openStream(conModo, streamOpts) : brain.openStream(conModo)), { signal: upstreamAbort.signal }),
              reloj.vivo,
            );
            // `envuelve` deja pasar cada evento tal cual y se queda una copia:
            // no cambia el orden, ni el contenido, ni el momento en que llega.
            return grabadora ? grabadora.envuelve(s) : s;
          },
          // Graceful termination: a tools-OFF stream the loop uses only to
          // compose a closing summary when a step-budget cap is hit, so the turn
          // ends with "here's what I did / what's pending" instead of a red error.
          ...(planEnElHistorial ? { systemUpdate: (msgs: readonly Message[]) => systemUpdateFor(msgs, planActivo) } : {}),
          // The custom agent types the conversation hasn't announced — at its first step, or after a step that wrote a
          // type's file (`refreshAgentTypes`) —, folded from the conversation itself, so a rebuilt turn repeats none.
          ...(listsAgentTypes ? { agentListing: (msgs: readonly Message[]) => agentListingMessage(agentTypes, msgs) } : {}),
          // The tools this turn's connectors give (lib/mcp-connectors/tools-delta.ts): what appeared or went since the
          // conversation last said so reaches Len as a message, not only as a change of the declarations. Without the
          // connectors read (a failure, or OPENLEN_MCP=0) nothing is said, rather than a false «gone».
          ...(conectores
            ? {
                connectorTools: (msgs: readonly Message[]) =>
                  connectorToolsMessage(
                    conectores.declarations.map((d) => String(d.name)).filter((name) => name !== SUGGEST_CONNECTORS_TOOL),
                    msgs,
                  ),
              }
            : {}),
          closeOut: (msgs) => {
            const conModo = planEnElHistorial ? msgs : withPlanSection(msgs, planActivo);
            const s = conSenales(streamWithRetry(() => brain.closeOut(conModo), { signal: upstreamAbort.signal }), reloj.vivo);
            return grabadora ? grabadora.envuelveCierre(s) : s;
          },
          // EL DIARIO SE ESCRIBE AQUÍ, y no dentro de `runAgentTool`, porque
          // aquí está el único sitio que ve la respuesta ENTERA —y el argumento
          // ENTERO— antes de que el bucle se quede sólo con lo que va al
          // modelo. Es la forma de Claude Code: guardar la llamada y su
          // `toolUseResult` juntos, y pintar el resumen aparte. Fail-soft por
          // construcción — `anotar` no lanza.
          //
          // `args` entra desde el 2026-09-18: sin él, «`editar_texto` falló»
          // no se puede leer, porque falta a qué selector apuntaba. Lo poda el
          // propio diario por tamaño, así que un documento de 42 KB entra como
          // `[43008 bytes]` y no como 42 KB en la fila.
          runTool: async (name, args) => {
            // Nada se escribe antes de la foto del principio.
            await fotoAntes;
            const outcome = await runToolWithAgentTypes(agentSession, depsDelTurno, name, args);
            diario.anotar(name, outcome.response, args);
            // LA CARPETA (pieza 9 de Len 2.5, carril B): los ficheros que cambió
            // esta herramienta, cada uno con la versión de su «antes», para
            // que «Deshacer» los devuelva con la página o no se ofrezca.
            if (isChildChat) {
              for (const f of outcome.ficherosTocados ?? []) ficherosDelHijo.add(f.ruta);
              if ((name === "Write" || name === "Edit") && typeof args.file_path === "string" && (outcome.response as { ok?: unknown }).ok !== false) ficherosDelHijo.add(args.file_path);
            }
            if (outcome.ficherosTocados?.length) emit("ficheros", { ficherosTocados: outcome.ficherosTocados });
            return outcome;
          },
          // ⚰️ Aquí se enchufaban `medirParaElModelo` (la medición con navegador
          // que volvía al MODELO tras cada tanda) y `verifyTurn` (los ojos al
          // cerrar, con su tarjeta `verificar_diseno`), los dos tras la palanca
          // `OPENLEN_AGENT_VISION`. Retirados el 2026-10-06 (plans/crear-es-len):
          // DeepSeek no mide nada por su cuenta, y la regla es DeepSeek. Lo que
          // queda del navegador del turno es lo que pide Len: `view_page` y
          // `use_page`, por `medirDelTurno` (arriba).
          // Deja pasar el evento TAL CUAL y se queda una copia de lo que hace
          // falta para registrar el turno: no cambia el orden, ni el contenido,
          // ni el momento en que llega al cliente.
          emit: (ev) => {
            registro.observar(ev);
            // A visual this turn drew, under the id its screen will report: a correction may name it before its card is
            // stored. k counts the cards with a widget, as the chat does.
            if (ev.type === "action" && ev.status !== "running" && ev.tool === SHOW_WIDGET && ev.widget) {
              noteWidgetDrawn(turnoId, widgetIdOf(filaId, visualesDibujados++), ev.widget.title ?? null);
            }
            if (ev.type === "compaction") {
              compactedThisTurn = true;
              stepRecorder?.onCompaction();
            }
            // Un reintento cambia la fila: `registro.texto` acaba de soltar lo
            // descartado, y `avance` la escribe ya, como tras un `text`. (El
            // reloj de silencio no va por aquí: lo rearma el `emit` de arriba
            // con cualquier evento.)
            if (ev.type === "text" || ev.type === "action" || ev.type === "retry") avance.tocar();
            emit(ev.type, ev);
          },
          onMutacion: () => {
            mutoDurable = true;
          },
          // H12-c · LO QUE LAS GUARDAS RECHAZARON también va al diario: nunca
          // pasa por `runTool`, y sin esto un turno que se estrelló contra la
          // guarda quedaba escrito como uno con tres llamadas y un tope.
          onRechazo: (tool, args, motivo) => {
            diario.anotar(tool, { ok: false, rechazada: true, error: motivo }, args);
          },
        });
        mutoDurable = mutoDurable || result.mutoDurable;
        transcripcionDelTurno = result.transcripcion ?? null;
        capturasQuitadas = result.offloadedScreenshots ?? [];
        marcaDelTurno = result.compactionMark ?? marcaDelTurno;
        corte = corteDelTurno({ ...result, mutoDurable: mutoDurable || estadoCambiado() });
        finDelTurno = result.topeAlcanzado ?? result.errorCode ?? (corte ? "cut" : "completed");
        motivoDelFin = result.topeAlcanzado ?? result.errorCode ?? (result.terminalError ? "cancelled" : null);
        detenido = canceladoAProposito && result.errorCode === "cancelled";

        // ⚰️ Aquí se guardaba la suite de la página (`marcarRegresiones` →
        // `actualizarSuite`). Ver arriba, donde se recogía: se fue con los ojos.
        // F2-T9 billing ruling (Jesús 2026-07-07): a turn that ended on a
        // terminal error (stopReason error/cancelled/max_tokens, or the
        // maxTurns/maxToolCalls caps) debits 0 credits — the user got no
        // usable output. ⚠️ Dos excepciones, las dos «hasta el techo»: el tope
        // de gasto (30/09) y el ■ del dueño (03/10, «como DeepSeek»). A clean end_turn finish charges normally, even
        // when a tool inside it returned {ok:false} as data or the turn
        // ended waiting on a confirm card.
        // El importe se calcula SIEMPRE, se cobre o no. Hasta el 25/08 vivía
        // dentro de la rama que cobra, así que el diario del cargo perdido
        // registraba el hecho y no el dinero: se podían contar los casos pero no
        // sumarlos, que es justo la pregunta que hay que responder.
        const { inputTokens, outputTokens, cachedTokens, thinkingTokens } = result.usage;
        // EL SEGUNDO PROVEEDOR (spec local 2026-10-16-second-provider §3.4b): se
        // COBRA lo cobrable —un respaldo no lo paga el usuario— y el libro guarda
        // lo que el turno VALÍA (`listCenticredits`). Sin respaldo, lo mismo.
        const credits = Math.max(1, creditosCobrables(result.usage, result.forgivenUsage));
        // The children still running count Len's whole turn against the cap.
        lenSpent = credits;
        const valia = Math.max(1, creditsForUsage(inputTokens, outputTokens, brain.creditRate(), cachedTokens));
        // EL LIBRO DE GASTO (spec local 2026-10-16-credit-ledger): la fila del
        // turno, con sus tokens, un `use` por proveedor que corrió (§3.5). Con
        // uno solo, los totales del bucle, que cuentan también lo que estimó
        // de un intento sin uso del proveedor.
        const filasDeUso = brain.providersUsed();
        const usosDelTurno: LedgerEntry["uses"] =
          filasDeUso.length > 1
            ? filasDeUso.map((u) => ({
                provider: u.provider,
                model: u.model,
                inputTokens: u.inputTokens,
                cachedTokens: u.cachedTokens,
                outputTokens: u.outputTokens,
                reasoningTokens: u.thinkingTokens,
                at: new Date(),
              }))
            : [
                {
                  provider: filasDeUso[0]?.provider ?? brain.lastProvider(),
                  model: filasDeUso[0]?.model ?? brain.modelId,
                  inputTokens,
                  cachedTokens,
                  outputTokens,
                  reasoningTokens: thinkingTokens,
                  at: new Date(),
                },
              ];
        const turnoDelLibro = (outcome: LedgerOutcome): LedgerEntry => ({
          surface: "agent_turn",
          outcome,
          projectId,
          actorId: miembro ? quien : null,
          refId: filaId,
          listCenticredits: valia,
          uses: usosDelTurno,
        });
        // Para el enfriamiento: 3 turnos seguidos con respaldo saltan al
        // principal 5 min (`lib/agent/provider-health.ts`).
        if (!creacionDelTurno) noteTurn({ primary: brain.firstProvider(), fellBack: brain.fellBack(), now: Date.now() });
        const gastoTokens = inputTokens + outputTokens > 0;
        /** Takes what the turn is worth from whoever pays it; returns the credits the person sees spent. */
        const pay = async (centicredits: number, outcome: LedgerOutcome): Promise<number> => {
          if (freeTurn) {
            await freeTurn.charge(centicredits, turnoDelLibro(outcome));
            return 0;
          }
          await chargeCredits(userId, centicredits, turnoDelLibro(outcome));
          if (miembro) await sumarGasto(projectId, quien, centicredits);
          return centicredits;
        };
        /** What nobody pays for is still OpenLen's cost: a free turn's counts for its day. */
        const giveAway = (): Promise<void> => (freeTurn ? freeTurn.charge(0, turnoDelLibro("error")) : recordUncharged(userId, turnoDelLibro("error")));
        if (!result.terminalError && !result.sinCobro) {
          // La entrada cacheada SÍ se cobra más barata desde el 2026-08-28:
          // `creditsForUsage` recibe `cachedTokens` y les aplica la tarifa
          // `cached` de `lib/credits.ts`. Este comentario decía lo contrario
          // —«visibility only»— porque describía la factura de Google, y era
          // cierto cuando el turno corría en Gemini. Hoy corre en Fireworks,
          // donde la caché es por réplica y el descuento es NUESTRO de aplicar.
          const cachedPct = inputTokens > 0 ? Math.round((cachedTokens / inputTokens) * 100) : 0;
          console.log(
            `[agent] ${brain.modelId} — in ${inputTokens} (cached ${cachedTokens}, ${cachedPct}%) / out ${outputTokens}` +
              // QUÉ PARTE DE LA SALIDA LA PUSO EL DIAL DE ESFUERZO. Los tokens
              // de razonamiento viajan DENTRO de `outputTokens` — lo afirma el
              // validador de `fireworks-client.ts`, que descarta la respuesta
              // si `thinkingTokens > outputTokens` —, así que `creditsForUsage`
              // ya los cobra a tarifa de salida sin decir cuántos son. Sin esta
              // cifra, calibrar la escalera de esfuerzo es mirar el recibo total
              // y adivinar. Sólo se imprime cuando el modelo pensó, para que un
              // turno sin razonamiento deje la línea igual que antes.
              (thinkingTokens > 0 ? ` / pensados ${thinkingTokens}` : "") +
              // CUANTO SE ACERCO AL TOPE, que es lo que no se podia saber.
              //
              // El tope AGOTADO ya se registra: `finishOnCap` cierra con
              // `terminalError: true` en sus dos salidas —tambien con el cierre
              // elegante, que solo se salta el evento `error`— asi que todo tope
              // cae en la rama de abajo y sale como `motivo=turn_limit`.
              //
              // Lo que no existia en ninguna parte es el turno que NO lo toco.
              // Y esa es la mitad que hace interpretable la otra: contar los
              // topes dice cuantas veces apreto, no si esta a punto de apretar.
              // Un turno de 5 vueltas contra un tope de 6 no dejaba rastro, y
              // decidir si subir el tope mirando solo los ceros es cambiar un
              // numero a ciegas. Con la distribucion, `grep -o 'vueltas=[0-9]*'`
              // sobre el diario la contesta sin gastar una corrida pagada.
              //
              // Va al FINAL y con `=`: al final para que la linea de antes siga
              // siendo un prefijo exacto y los greps que ya existen no se
              // enteren; con `=` porque esto nace para contarse a maquina, igual
              // que el `motivo=` de la rama de abajo.
              ` / vueltas=${result.turns} llamadas=${result.toolCalls}` +
              // Y SI HUBO RESPALDO, quiénes (spec §3.5): al final, para que lo
              // de antes siga siendo un prefijo exacto.
              (brain.fellBack() ? ` / proveedores=${brain.firstProvider()},${brain.lastProvider()}` : ""),
          );
          cobrado = await pay(credits, "ok");
        } else if (result.topeAlcanzado === "budget_limit") {
          // 🔴 AL TECHO SE COBRA LO GASTADO, HASTA EL TECHO (Jesús, 2026-09-30).
          //
          // Los demás topes cobran 0 (la regla del 07/07: «el usuario no recibió
          // nada utilizable»). Éste no: lo hecho hasta el techo queda guardado y
          // el cierre lo cuenta. Cobrar 0 convertiría el techo en un pase gratis
          // de hasta 30 créditos cada vez. Lo que pase del techo —la última
          // llamada y el cierre— lo paga la casa: el techo es la promesa.
          const alTecho = Math.min(credits, techo);
          console.log(
            // Con lo de los subagentes: el techo los cuenta (`spend.over()`), y sin ellos la línea
            // decía «gastado 1214, techo 3000» de un turno que sí llegó (06/11, hijos 2188).
            `[agent] tope de gasto — ${alTecho} credits (gastado ${credits}, subagentes ${spend.children()}, techo ${techo})` +
              ` / vueltas=${result.turns} llamadas=${result.toolCalls} motivo=budget_limit`,
          );
          cobrado = await pay(alTecho, "budget_limit");
        } else if (canceladoAProposito && result.errorCode === "cancelled") {
          // 🔴 EL ■ COBRA LO QUE SE USÓ, HASTA EL TECHO (Jesús, 03/10: «como
          // DeepSeek lo hace»).
          //
          // En el arnés de DeepSeek el usuario paga cada token que el modelo
          // llegó a gastar, también en un turno cancelado: su contador cierra
          // cada intento termine como termine. Aquí el ■ cobraba 0 por la regla
          // del 07/07, que es de cuando el ■ deshacía lo hecho; desde 2.1 lo hecho
          // se queda, y cobrar 0 era un pase gratis igual que el del techo (30/09).
          //
          // Sólo el ■ de verdad: `canceladoAProposito` lo pone el `abortar` de
          // `POST /api/agent/cancelar`. El perro del silencio también aborta, y
          // eso es nuestro: sigue por la rama de abajo, en 0. Sin tokens gastados
          // —el ■ llegó antes de la primera respuesta— no hay nada que cobrar: el
          // suelo de 1 de `credits` es para un turno que sí trabajó.
          const usado = inputTokens + outputTokens > 0 ? Math.min(credits, techo) : 0;
          console.log(
            `[agent] ■ del dueño — ${usado} credits (gastado ${credits}, techo ${techo})` +
              ` / vueltas=${result.turns} llamadas=${result.toolCalls} motivo=cancelled`,
          );
          cobrado = usado > 0 ? await pay(usado, "cancelled") : 0;
        } else if (!result.terminalError && result.sinCobro) {
          // 🔴 CERRADO CON ELEGANCIA, SIN COBRO (revisión pre-deploy del
          // 2026-09-22). El bucle redacta el cierre de dos turnos que antes
          // morían en el tope —el modelo que insiste en lo rechazado y el
          // guardado que choca dos veces—, y el tope no se cobra. Cerrarlos mejor
          // no puede cambiar quién paga. Mismo `cargo perdido` que el tope, para
          // que `grep` los sume con él.
          //
          // El choque va por `console.error`: dos choques seguidos tras los
          // reintentos internos casi nunca son un cruce inocente, y el único caso
          // de producción (15/09) fue un fallo nuestro. Tiene que verse.
          const linea = `[agent] turno sin cobro — 0 credits${
            mutoDurable ? ` (MUTÓ: cargo perdido de ${credits})` : ""
          } motivo=${result.sinCobro}`;
          if (result.sinCobro === "conflicto") console.error(`${linea} proyecto=${projectId}`);
          else console.log(linea);
          // No se cobra, pero costó: el libro lo anota con 0 cobrado.
          if (gastoTokens) await giveAway();
        } else {
          // 🔴 EL CARGO PERDIDO, dicho en voz alta. La regla de facturación
          // (Jesús, 2026-07-07) es 0 créditos en terminal — pero cuando el
          // turno YA mutó, «no hubo salida utilizable» deja de ser cierto: la
          // página del usuario cambió. Se registra para poder decidirlo con
          // datos; NO se cobra por decisión propia.
          // DECISIÓN de Jesús (2026-08-25): medir antes de cambiar la regla. Por
          // eso el importe va en la línea — `grep "cargo perdido"` sobre el diario
          // suma lo que se regala, en vez de contar cuántas veces se regala algo.
          // 🔴 Y POR QUÉ TERMINÓ MAL, que es lo que faltaba. La línea era la
          // misma para «el dueño pulsó ■», «Fireworks se cayó» y «se acabaron
          // las vueltas» — tres cosas que piden tres reacciones distintas, y
          // sólo una es una avería. El 2026-09-03 costó una investigación
          // entera: un turno abortado al remontarse el panel se persiguió como
          // un fallo del proveedor, con re-corrida de un documento de 206 KB
          // para descartar el tamaño.
          //
          // `motivo=` va SUELTO al final y el prefijo no se toca: los greps que
          // ya existen sobre `terminal-error` y `cargo perdido` siguen valiendo.
          const motivo = result.errorCode ?? result.topeAlcanzado ?? "desconocido";
          console.log(
            `[agent] terminal-error turn — 0 credits${
              mutoDurable ? ` (MUTÓ: cargo perdido de ${credits})` : ""
            } motivo=${motivo}`,
          );
          if (gastoTokens) await giveAway();
        }
        // `mutoDurable` viaja en el terminal: el cliente lo necesita para NO
        // pintar en rojo un turno cuyo cambio ya vive en la base. Sin esto el
        // usuario pulsaba «Reintentar» y aplicaba el mismo cambio dos veces.
        // 🔴 Y EL TOPE VIAJA EN EL TERMINAL. `topeAlcanzado` existía en
        // `AgentLoopResult` desde el 30/08 con un comentario explicando por qué
        // hacía falta —«el caso del tope suele ser el MENOS visible: cuando
        // `closeOut` redacta el cierre elegante no se emite ningún evento
        // `error`»— y no salía de la ruta: lo leían las evals y nadie más. El
        // usuario veía un turno verde y limpio sobre una faena a medias.
        // LA FILA, CERRADA ANTES DE AVISAR: quien lea la conversación al recibir
        // el `done` —el panel, Len-Bench— tiene que encontrarla ya completa.
        // Las ramas que no cobran dejan `cobrado` en null: el modelo costó 0. Lo
        // que cobraron las herramientas se suma siempre: ya está cobrado, acabe
        // como acabe el turno (N42).
        cobrado = (cobrado ?? 0) + chargedByTools;
        // 🔴 PIEZA 8 · EL CONDUCTOR DE RONDAS (`goal-round-driver` de DeepSeek),
        // ANTES de cerrar la fila: lo que decida es parte de la foto que se
        // guarda. Las paradas son las suyas: el ■ en una ronda la deja en pausa
        // (sólo el dueño la reanuda) y en otro turno desarma; un turno que
        // revienta desarma; una pregunta sin contestar espera al dueño (su
        // respuesta es un turno, y al cerrarlo se sigue); al tope de rondas,
        // atascado. El techo de un turno NO para (cada ronda trae el suyo, y
        // Jesús lo dijo: sin tope propio de créditos); lo que para es el saldo.
        let siguiente: GoalSnapshot | null = null;
        let rondaParada: "credits" | "free" | null = null;
        if (goalActual) {
          const cancelado = canceladoAProposito && result.errorCode === "cancelled";
          const revento = result.terminalError && !cancelado && result.topeAlcanzado === null;
          // El conductor de DeepSeek no mira preguntas: reserva la ronda siguiente
          // al quedar libre. Aquí una pregunta CIERRA el turno (pieza 3), y sólo
          // entonces se espera al dueño; si el turno siguió (lo escrito por el
          // dueño, lote 7-8), encadena como allí. Lo dice el bucle, no las tarjetas.
          const preguntaSinContestar = result.endedOnQuestion === true;
          if (cancelado) {
            if (rondaDelTurno && goalActual.phase === "active") goal.commit(pauseGoal(goalActual, goalActual), "disarmed");
            else if (goalArmado) goal.commit(goalActual, "disarmed");
          } else if (revento) {
            if (goalArmado) goal.commit(goalActual, "disarmed");
          } else if (!preguntaSinContestar && goalActual.phase === "active" && goalArmado) {
            if (goalActual.roundsStarted >= goalActual.maxGoalRounds) {
              goal.commit(
                blockGoal(goalActual, goalActual, {
                  code: "round-limit",
                  message: `Goal reached its configured limit of ${goalActual.maxGoalRounds} rounds.`,
                }),
                "disarmed",
              );
            } else {
              const saldo = freeTurn ? null : await getCreditState(userId).catch(() => null);
              const gratis = freeTurn ? await freeStanding(quien) : null;
              if (freeTurn && (!gratis || gratis.spent)) {
                goal.commit(goalActual, "disarmed");
                rondaParada = "free";
              } else if (!freeTurn && (!saldo || saldo.balance < 1)) {
                goal.commit(goalActual, "disarmed");
                rondaParada = "credits";
              } else {
                siguiente = goalActual;
              }
            }
          }
        }
        // Lo que cambió, antes del `done`: el cliente lo engancha a este turno.
        // Sin llamadas a herramientas no pudo cambiar nada y no se mira.
        // And before the row closes: a chat that follows the turn by its row (reloaded halfway) reads it once closed, and
        // by then it must say it can be undone. Nor does the goal's next round get into this turn's changes.
        if (result.toolCalls > 0) await emitirCambios();
        await cerrarFila();
        // THE IDLE SUMMARY (spec local 2026-11-13-conversar-todo-el-mes, piece B): the turn ended well and its row
        // is written. If the conversation is long, its summary is armed to be written a little before the
        // provider's cache expires, with the very request the provider has cached; it waits on this turn's row
        // and a turn that comes back cold starts from it (see `promoteIdleSummary` above). The next turn of the
        // conversation cancels it. Not armed for a turn that failed, was stopped or compacted, nor for a short
        // conversation — which then holds nothing in memory. And only for a turn A PERSON started, in the chat
        // it belongs to: Len Watch works in a copy and writes its row in the PARENT's chat, where its summary
        // would become the mark of a conversation it never saw; and a task that runs every hour would pay, every
        // hour, for a summary the next run — still warm — ignores.
        try {
          const personStartedItHere = !programadaDelTurno && proyectoDelChat === projectId;
          const endedWhole = finDelTurno === "completed" && !detenido && !asistenteBorrado && !marcaDelTurno && !compactedThisTurn;
          // THE CHAT'S TITLE (spec local 2026-11-28-varios-chats-como-claude-code): after a person's turn that ended, as
          // Claude Code titles a session — off the turn's path, never awaited; the chat's own rules say whether to ask.
          if (loEscribioUnaPersona && finDelTurno === "completed" && !detenido && prompt.trim()) {
            void maybeTitleChat({ chatId: charlaDelTurno, ownerId: userId, personText: prompt, projectId: proyectoDelChat, memberId: miembro ? quien : null, ...(freeTurn ? { pay: freeTurn.charge } : {}) });
          }
          // Not after a free turn: a summary for somebody who may not come back; cold, the history is trimmed for nothing.
          if (!freeTurn && idleSummaryEnabled() && personStartedItHere && endedWhole && result.transcripcion?.length) {
            // What the turn LAST sent, as Claude Code's idle compaction forks on its last request: the loop
            // drops the oldest screenshots from its own messages when the conversation passes the limit, and
            // which ones go follows from how many there have been — the same answer here.
            const idleMessages = applyScreenshotBudget([...messagesBeforeLoop, ...result.transcripcion]);
            const minTokens = idleSummaryMinTokens();
            if (estimateTokens(idleMessages) >= minTokens) {
              // The job is built OUTSIDE this handler, from plain values (lib/agent/idle-summary-job.ts): a
              // function written here would keep everything this turn holds alive for the hour it waits.
              const jobInput = {
                key: idleKey,
                messages: idleMessages,
                transcriptLength: result.transcripcion.length,
                minTokens,
                projectId,
                conversation: charlaDelTurno,
                rowId: filaId,
                ownerId: userId,
                memberId: miembro ? quien : null,
                rate: brain.creditRate(),
                planActive: planActivo,
                provider: brain.lastProvider(),
                model: brain.modelId,
                brain: { tools, requestId: projectId, esfuerzoDelTurno, esfuerzoDelUsuario, mode },
              };
              // The return bench writes the summary itself: its server hands it the job in a file and arms
              // nothing (lib/agent/idle-summary-capture.ts; refused in production). Otherwise the timer, and
              // the call has until the conversation would be cold to answer.
              if (!captureIdleSummaryJob(jobInput) && !armIdleSummary(idleSummaryJobFor(jobInput), idleSummaryDelayMs(), { deadlineMs: idleSummaryDeadlineMs() }))
                console.warn(`[idle-summary] ${idleKey}: not armed — too many conversations are already waiting`);
            }
          }
        } catch (err) {
          // A summary nobody asked for can never cost the turn that just ended well.
          console.warn(`[idle-summary] ${idleKey}: could not be armed — ${err instanceof Error ? err.message : String(err)}`);
        }
        // LA RONDA SIGUIENTE, con la fila de ésta ya escrita (su historial la
        // ve entera) y ANTES del `done`, que la anuncia: el chat la sigue como
        // sigue un turno que llega en curso del servidor (Len 2.1). Nadie lee su
        // stream —su cuerpo se cancela—, así que corre como un turno sin cliente.
        if (siguiente) {
          const fila = randomUUID();
          try {
            const res = await correrTurno(
              userId,
              {
                projectId,
                prompt: "",
                turnId: fila,
                // The goal lives in its chat: its next round too (spec local 2026-11-28-varios-chats-como-claude-code).
                conversationId: charlaDelTurno,
                ...(pageSlug ? { page: pageSlug } : {}),
                ...(esfuerzoDelTurno ? { esfuerzo: esfuerzoDelTurno } : {}),
                ...(body?.mode !== undefined ? { mode: body.mode } : {}),
                ...(body?.zonaHoraria !== undefined ? { zonaHoraria: body.zonaHoraria } : {}),
              },
              { url: req.url, signal: new AbortController().signal },
              { round: { goalId: siguiente.id, revision: siguiente.revision, round: siguiente.roundsStarted + 1, artifactMessageId } },
            );
            if (res.ok && res.headers.get("content-type")?.startsWith("text/event-stream")) {
              void res.body?.cancel().catch(() => undefined);
              rondaSiguiente(filaId, fila);
              siguienteFila = fila;
            } else {
              console.warn(`[agent] la ronda siguiente no arrancó (${res.status})`);
              disarmGoal(projectId);
            }
          } catch (err) {
            console.warn("[agent] la ronda siguiente no arrancó", err);
            disarmGoal(projectId);
          }
        }
        emit("done", {
          turns: result.turns,
          toolCalls: result.toolCalls,
          // Pieza 8: el encargo como queda, y la ronda que sigue (o por qué no).
          ...(goalActual ? { goal: goalActual, goalActivation: goalArmado ? "armed" : "disarmed" } : {}),
          ...(siguienteFila ? { round: { next: siguienteFila } } : rondaParada ? { round: { stopped: rondaParada } } : {}),
          ...(mutoDurable ? { mutoDurable: true } : {}),
          ...(result.topeAlcanzado ? { topeAlcanzado: result.topeAlcanzado } : {}),
          // LO QUE COBRÓ Y TARDÓ, en números (centicréditos y ms): la frase la
          // compone el cliente en su idioma, como el tope (plans/new-chat/).
          centicredits: cobrado,
          durationMs: Date.now() - empezo,
        });
        close();
      } catch (err) {
        console.error("[agent] stream failed", err);
        // Pieza 8: el bucle reventó: el encargo se desarma y no se encadena (DeepSeek, `agent/error`).
        if (goalArmado) {
          goalArmado = false;
          disarmGoal(projectId);
        }
        const code: AgentErrorCode = "upstream";
        corte = corteDelTurno({ terminalError: true, topeAlcanzado: null, errorCode: code, mutoDurable: mutoDurable || estadoCambiado() });
        finDelTurno = code;
        motivoDelFin = code;
        // La fila, cerrada antes de avisar, como en el final bueno; y lo que cambió, antes que ella.
        if (mutoDurable) await emitirCambios();
        await cerrarFila();
        emit("error", { message: err instanceof Error ? err.message : "Unknown error", code });
        // Y aquí también: el bucle reventó, pero si ya había escrito, el cambio
        // es igual de durable. El `done` cierra el turno con el aviso en vez de
        // dejar un rojo sobre una página que sí cambió.
        if (mutoDurable) {
          emit("done", { turns: 0, toolCalls: 0, mutoDurable: true });
        }
        close();
      } finally {
        reloj.parar();
        toolWatch?.stop();
        // Before whatever this end launches: a turn that carries notices is another free one.
        freeTurn?.end();
        stepRecorder?.finish({ endReason: finDelTurno ?? "upstream" });
        // La terminal del turno (F1, plans/len-agente-2026), si se usó: su hilo
        // muere con el turno. Nunca tumba el cierre, y no se ESPERA: con el
        // `await` el cierre del navegador de abajo llegaba tarde (lo cazó
        // route.test.ts, «el navegador del turno se cierra al acabar»).
        // Con la caja (LA TERMINAL REAL), además guarda lo pendiente, la pausa y la cobra: por eso los deps.
        closingTerminal ??= cerrarTerminalDeLaSesion(agentSession, deps).catch(() => undefined);
        // Y LA PESTAÑA DEL TURNO (`use_page`, 14/10): su Chromium muere con él.
        void closeBrowserTab(agentSession.browserTab).catch(() => undefined);
        // And the turn's MCP connections (spec local 2026-11-06-conectores-mcp, §5.4): they live one turn.
        void conexionesDelTurno?.closeAll().catch(() => undefined);
        // 🔴 LA FILA DEL TURNO, TAMBIÉN AQUÍ, por si ningún final llegó a
        // cerrarla (`cerrarFila` es idempotente). ANTES de sacar el turno del
        // mapa: mientras el mapa lo tiene, una fila `en_curso` se lee como viva
        // (`turnoDeLaFila`); fuera de él, como huérfana y cortada.
        await cerrarFila();
        // Lo último que el turno escribe ya salió o está saliendo: al apagarse, el
        // proceso ya no tiene que esperarlo por él.
        void Promise.all([stepRecorder?.flush(), closingTerminal]).finally(stopFlushOnExit);
        // EL TURNO SE CIERRA PASE LO QUE PASE. Si no, su fila se queda con la
        // correccion que nadie leera y ocupando sitio en el mapa.
        cerrarTurno(turnoId);
        if (proyectoDelChat === projectId) {
          if (rowWritten && transcripcionDelTurno?.length && !compactedThisTurn && !asistenteBorrado && messagesBeforeLoopForSideQuestion) {
            setWarmSideQuestionSnapshot(charlaDelTurno, {
              projectId,
              speakerId: quien,
              brain: { tools, requestId: projectId, esfuerzoDelTurno, esfuerzoDelUsuario, mode },
              messages: applyScreenshotBudget([...messagesBeforeLoopForSideQuestion, ...transcripcionDelTurno]),
              planActive: planActivo,
              provider: brain.lastProvider(),
            });
          } else {
            clearSideQuestionSnapshot(charlaDelTurno);
          }
        }
        // LEN'S SUBAGENTS: a notice that arrived after this turn's last look goes on in a server turn — right after
        // `cerrarTurno`, so a child settling from now on sees no live turn and launches it itself.
        if (subagentsOn && hasNotices(noticeKey) && !hayTurnoVivoEnElChat(charlaDelTurno) && !noticeTurnPending(noticeKey)) {
          setNoticeTurnPending(noticeKey, true);
          launchNoticeTurn(projectId, quien);
        }
        // CHILD CHATS (spec local 2026-12-24-chats-hijos, §5.4): what came of it goes back to the chat that opened it —
        // once nothing of it is left to run: not a round of its goal, nor its subagents, nor the turn that reads them.
        if (
          isChildChat && filaAbierta && siguienteFila === null && !hayTurnoVivoEnElChat(charlaDelTurno) &&
          liveInChat(noticeKey) === 0 && !hasNotices(noticeKey) && !noticeTurnPending(noticeKey)
        ) {
          const asks = registro.tarjetas.some((t) => asksTheOwner(t.tool) && !t.respuesta);
          const how = asks ? "waiting" : finDelTurno === "completed" ? "done" : "stopped";
          void childTurnEnded({
            chatId: charlaDelTurno,
            personId: quien,
            byPerson: loEscribioUnaPersona,
            how,
            ...(how === "stopped" ? { reason: detenido ? "stopped by your user" : (finDelTurno ?? "upstream") } : {}),
            text: registro.finalText.trim(),
            files: [...ficherosDelHijo],
            locale: idiomaDelTurno,
          }).catch((err: unknown) => console.warn("[child-chats] how this chat's turn ended couldn't be told", err));
        }
        // One image after the complete turn, including cancelled turns that
        // saved work. The queue waits if another turn already owns the project.
        if (mutoDurable) {
          void import("@/lib/projects/thumbnail-jobs")
            .then(({ scheduleDraftThumbnail }) => scheduleDraftThumbnail(projectId))
            .catch((error) => console.warn("[thumbnail] could not schedule draft", error));
        }
        // CUÁNTOS TURNOS TERMINAN SIN NADIE MIRANDO, contado desde el día uno.
        if (clienteSeFue) console.log(`[agent] turno terminado sin cliente turno=${turnoId}`);
        // 🔴 LEN 2.1 · Y SE LE AVISA (diagnóstico §4.4 punto 5). Es la otra mitad
        // de «cierra, Len sigue, te aviso». Sólo si el turno hizo algo y nadie
        // lo paró a propósito: quien pulsó ■ ya sabe que acabó. Por push (el
        // correo lo salta), con la clave de la fila para no repetir. El módulo
        // se carga sólo aquí: la inmensa mayoría de turnos no lo necesita.
        // FAIL-SOFT: un aviso que no sale no le cuesta el turno a nadie.
        // A turn Len's message woke has its own push, at its close, only when it has something for its person. And Len's
        // turn an agent's message woke tells the owner only its CLOSING, never a turn that only answered the agent
        // (decision 12 and ruling R6-1, Len's side; final review m4).
        const wokenClosing = wokenByMessage ? registro.afterLastStep.trim() : null;
        if (clienteSeFue && !canceladoAProposito && !asistenteBorrado && !lenMessage && wokenClosing !== "" && registro.hayAlgo(mutoDurable) && siguienteFila === null) {
          try {
            const { scheduleNotification } = await import("@/lib/notifications/dispatch");
            await scheduleNotification(
              avisoDelTurno({ projectId, userId, texto: wokenClosing ?? registro.texto, tarjetas: registro.tarjetas, ...(asistente ? { asistente: { id: asistente.id, name: asistente.name, slug: asistente.slug } } : {}) }),
              `len-turno:${filaId}`,
            );
          } catch (err) {
            console.warn("[agent] no se pudo avisar del turno terminado", err);
          }
        }
        // Y EL NAVEGADOR TAMBIÉN. Un Chromium por turno que nadie cierra es una
        // fuga con nombre y apellidos en una caja de 4 GB. Va aquí, con el
        // cierre del turno, por el mismo motivo: el turno que revienta es
        // justamente el que se lo dejaría abierto.
        await cerrarNavegadorDelTurno();
        // FAIL-SOFT y del todo: una grabación es una herramienta de
        // diagnóstico, y no puede costarle el turno a nadie ni ensuciar la
        // respuesta. Si el directorio no existe, si el disco está lleno o si el
        // JSON no serializa, se dice por consola y se sigue.
        if (grabadora && !grabadora.vacia) {
          try {
            const grabado = {
              ...grabadora.resultado({
                modelId: brain.modelId,
                requestId: projectId,
                ...(mode !== "len" ? { mode } : {}),
              }),
            };
            const { writeFile, mkdir } = await import("node:fs/promises");
            const { join } = await import("node:path");
            await mkdir(dirGrabacion!, { recursive: true });
            const destino = join(dirGrabacion!, nombreDeFichero(grabado));
            await writeFile(destino, JSON.stringify(grabado, null, 2), "utf8");
            console.log(`[agent] turno grabado en ${destino}`);
          } catch (err) {
            console.warn("[agent] no se pudo grabar el turno", err);
          }
        }
      }
    },
    // 🔴 EL TURNO NO MUERE CON EL CLIENTE (Len 2.1).
    //
    // Hasta aquí esto abortaba el modelo, así que cerrar la pestaña, perder la
    // red o que el móvil se durmiera mataba el turno a media faena
    // (diagnóstico de 2.1, §3.1). La vara es Claude Code: el trabajo pertenece a
    // la sesión, no a la vista; al desconectarse, si la sesión sigue viva, el
    // trabajo sigue. El canal ya descarta en silencio lo que no puede
    // escribir (`lib/ai/sse.ts`), así que el bucle sigue y la fila se escribe
    // igual en el `finally`.
    //
    // Parar es una petición aparte: `POST /api/agent/cancelar`. Y lo que acota
    // un turno sin nadie delante es el reloj de silencio (un cuelgue) y el
    // techo de dinero del turno, no la conexión.
    cancel() {
      clienteSeFue = true;
      console.log(`[agent] el cliente se fue; el turno sigue turno=${turnoId}`);
    },
  });

  return new Response(sse, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}

/** El cuerpo vive en lib/ai/sse; el nombre local se queda porque lo usan
 *  decenas de sitios y renombrarlos no aclara nada. */
/**
 * `code` es para los fallos que un USUARIO puede provocar; `message` para los
 * que sólo alcanza un cliente roto o nosotros.
 *
 * POR QUÉ LA DISTINCIÓN. El panel pinta `error` TAL CUAL cuando es una cadena
 * (chat-panel.tsx), así que cada `errorJson(413, "Page too large…")` llegaba a
 * un usuario japonés en inglés. La regla ya estaba escrita en este repo —código
 * y campos, que el cliente componga— y aquí no se aplicaba.
 *
 * No se convierten los diez: `projectId is required` sólo lo ve un `curl`, y
 * traducir un fallo sin lector es trabajo perdido. Se convierten los que un
 * usuario SÍ toca. ⚠️ `unauthorized` y los 404 SÍ los alcanza la interfaz (una
 * sesión que caduca, un proyecto o una página borrados en otra pestaña; visto en
 * el taller el 03/10, N44 de plans/new-chat/): el chat los compone por el ESTADO
 * HTTP, sin código (`components/workspace-v2/chat/http-error.ts`).
 */
function errorJson(status: number, message: string, code?: string): Response {
  return jsonResponse(code ? { error: message, code } : { error: message }, status);
}

// `@Len` desde un hilo del código (y un pedido por correo): el servidor llama
// al turno sin la puerta HTTP, como la ronda de un encargo (lib/agent/turnos-desde-el-servidor.ts).
registrarCorredorDeTurnos((userId, body, req, opts) =>
  conAutor(userId, () => correrTurno(userId, body as CuerpoDelTurno, req, opts)),
);

export const OPTIONS = respuestaPrevia;
