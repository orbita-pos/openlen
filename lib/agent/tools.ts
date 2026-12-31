// F1 agent tool runtime — the three tool bodies the model can call
// (leer_estado, editar_pagina, toggle_module), all built on existing
// cores (settings-patch, html-ops, versions, chat/store).
// No new persistence logic here — this wires the model's function calls
// to the same read-modify-write paths the UI buttons already use.
//
// Deps are injected (AgentDeps) so the tool bodies are unit-testable with
// zero DB — realDeps() is the thin drizzle-backed implementation used at
// runtime, and is deliberately NOT unit-tested (the fakes are).
//
// Every tool error is DATA, not a thrown exception: the model gets
// {ok:false, error} back in its functionResponse and decides what to do
// next (retry, ask leer_estado, give up). runAgentTool wraps the whole
// dispatch in try/catch so a bug in one tool can never crash the agent
// loop mid-conversation.

import { readFile } from "node:fs/promises";
import {ARTIFACT_TOOLS} from "@/lib/artifacts/tools";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import {
  editImage,
  OPENAI_IMAGE_EDIT_MODEL_ID,
  realImageEditTransport,
  type ImageEditInput,
  type ImageEditResult,
} from "@/lib/ai/image-edit-core";
import { getOrCreateOwnerChatUser } from "@/lib/chat/store";
import { stripOpIds } from "@/lib/html-ops";
import type { Diagnostico } from "@/lib/agent/diagnosticos";
import type { InlineImage } from "@/lib/ai-gateway";
import type { NodeModulesView } from "@/lib/apps/npm/node-modules";
import type { CheckResult } from "@/lib/apps/checker/checker-core.mjs";
import type { FunctionsCurl } from "@/lib/functions/curl-types";
import type { StripeStateForLen } from "@/lib/stripe/state";
import type { EmailStateForLen } from "@/lib/project-email/state";
import type { ConnectStoreResult } from "@/lib/shopify/connect";
import type { ShopifyStateForLen } from "@/lib/shopify/state";
import type { StripeForCard } from "@/lib/stripe/card";
import type { StripeReleasePreview } from "@/lib/stripe/preview";
import type { AppBundle } from "@/lib/apps/bundler/bundle-app";
import type { TestRun } from "@/lib/apps/tests/run-tests";
import type { InstallOutcome, InstallRequest } from "@/lib/apps/npm/install";
import type { TypesAndLintState } from "@/lib/agent/types-and-lint";
import type { EnvTarget } from "@/lib/apps/env/rules";
import { chargeCredits } from "@/lib/credits";
import type { LedgerUse } from "@/lib/credit-ledger";
import { deshacerSobreLoActual, ultimaEscrituraDeLen } from "@/lib/agent/deshacer-lo-de-len";
import { pantallaDe, vistaConCarpeta, vistaParaMedir, type ContextoDeVista } from "@/lib/lienzo/documento";
import { buildOutputFiles, formatReservedCollisionError } from "@/lib/projects/build-output";
import { newBrowserTabHolder, validarPasos, type BrowserTabHolder, type PasoDeUso } from "@/lib/agent/pasos-de-uso";
import type { SignedInAs } from "@/lib/agent/usar-pagina";
import type { DataChangesPreview } from "@/lib/backend/data-changes-types";
import type { VisitSignIn } from "@/lib/backend/auth/visit-session";
import type { OpDescrita } from "@/lib/agent/ops-descritas";
import { getUserMemory, setPersonalLenMd } from "@/lib/agent/user-memory";
import type { MemoryNote } from "@/lib/agent/memory/note";
import type { SkillScope } from "@/lib/agent/skills/paths";
import type { StoredSkill } from "@/lib/agent/skills/store";
import type { SkillSet } from "@/lib/agent/skills/registry";
import type { DeliveredFile } from "@/lib/agent/skills/present";
import { webDelServidor, type WebDeps } from "@/lib/agent/web/buscar";
import { NOMBRE_WEB_FETCH, NOMBRE_WEB_SEARCH, toolWebFetch, toolWebSearch } from "@/lib/agent/web/herramientas";
import { IMAGE_SEARCH, commonsDelServidor, toolImageSearch, type CommonsDeps } from "@/lib/agent/web/image-search";
import type { WebSource } from "@/lib/agent/web/sources";
import { SEARCH_PLACES, serverPlacesDeps, toolSearchPlaces, type PlacesDeps } from "@/lib/agent/places-tool";
import type { PlacesMapCardData, UserLocation } from "@/lib/places/types";
import { activeHtml } from "@/lib/page-engine/persist";
import { actualizarData } from "@/lib/projects/escribir-data";
import { adoptPlaceholderTitle, leerCambiosSinPublicar, renameProject, setProjectUserBrief } from "@/lib/projects";
import { extForMime, getAssetStorage } from "@/lib/projects/assets";
import { validateUrl } from "@/lib/style-match/scrape/validate-url";
import { validateSubdomain } from "@/lib/subdomain/validate";
import {
  applySettingsPatch,
  validateSettingsPatch,
  type SettingsPatchBody,
  type SettingsPatchOutcome,
} from "@/lib/projects/settings-patch";
import type { AppDeProyecto, BuildOfProject, ProjectData } from "@/lib/projects/types";
import { multiLangEnabled } from "@/lib/projects/multi-lang-enabled";
import { unifiedProjectEnabled } from "@/lib/projects/unified-enabled";
import { CONVERTIR_EN_APP, toolConvertirEnApp } from "@/lib/agent/convertir-en-app";
import type { ResultadoDeDeshacer } from "@/lib/projects/deshacer-turno";
import { erroresDeLaApp, problemasDelCascaron } from "@/lib/agent/compila-la-app";
import { textoDeDiagnostico } from "@/lib/apps/compilador";
import { createVersion, type VersionSource } from "@/lib/projects/versions";
import { isPublishLocale } from "@/lib/publish/publish-locales";
import {
  AGENT_MODULES,
  MODULE_NOMBRE,
  type AgentModule,
} from "@/lib/agent/catalog";
import { searchCuratedPhotos } from "@/lib/agent/photo-search";
import type { Leidos } from "@/lib/agent/ficheros/read";
import {
  esHerramientaDeFicheros,
  guardarFichero,
  paginaPedida,
  toolEdit,
  toolGlob,
  toolGrep,
  toolMultiEdit,
  toolRead,
  toolWrite,
} from "@/lib/agent/herramientas-de-ficheros";
import { factsToCheck, MAX_FACTS } from "@/lib/agent/facts-to-check";
import { ficherosDelSitio, leerFichero, pageOfAddress, rutaDePagina, rutaRelativa, sinOpIds } from "@/lib/agent/ficheros/sitio";
import { isPublishableFolderPath } from "@/lib/agent/ficheros/folder";
import { isLegacyMemoryPath, memoryLayerOf } from "@/lib/agent/ficheros/len-md";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import { NOMBRE_BASH } from "@/lib/agent/terminal/declaracion";
import { terminalWithTheBox, toolBash } from "@/lib/agent/terminal/herramienta";
import type { TerminalBackend } from "@/lib/agent/terminal/backend";
import type { AgentMode } from "@/lib/agent/dynamis";
import type { CambiosDelComando } from "@/lib/agent/terminal/cambios-del-comando";
import type { OwnerReason } from "@/lib/agent/owner-reason";
import { createConcurrencyLimit } from "@/lib/agent/concurrency-limit";
import {
  ASK_CANCELLED_ERROR,
  ASK_USER_QUESTION,
  CONNECT_EMAIL_DOMAIN,
  QUESTION_DISMISSED,
  RECOMMENDED_SUFFIX,
  REQUEST_SECRETS,
  answerSummary,
  questionText,
  validateQuestions,
  type AskUserResult,
  type UserQuestion,
} from "@/lib/agent/ask-user-question";
import { ENTER_PLAN_MODE, EXIT_PLAN_MODE } from "@/lib/agent/plan-mode";
import { toolEnterPlanMode, toolExitPlanMode } from "@/lib/agent/plan-mode-tools";
import { toolRequestSecrets } from "@/lib/agent/request-secrets";
import { toolConnectEmailDomain } from "@/lib/agent/connect-email-domain";
import { CONNECT_SHOPIFY_STORE, toolConnectShopifyStore } from "@/lib/agent/connect-shopify-store";
import { SET_FORM_AUTO_REPLY, toolSetFormAutoReply } from "@/lib/agent/form-auto-reply";
import type { FunctionsReleasePreview } from "@/lib/functions/publish-errors";
import type { GoalActivation, GoalSnapshot } from "@/lib/agent/goal";
import { CREATE_GOAL, GET_GOAL, UPDATE_GOAL, toolCreateGoal, toolGetGoal, toolUpdateGoal } from "@/lib/agent/goal-tools";
import {
  SCHEDULE_CREATE,
  SCHEDULE_DELETE,
  SCHEDULE_LIST,
  SCHEDULE_UPDATE,
  toolScheduleCreate,
  toolScheduleDelete,
  toolScheduleList,
  toolScheduleUpdate,
  type ScheduledTasksDeps,
} from "@/lib/agent/schedule-tools";
import { INTERRUPT_AGENT_TOOL, LIST_AGENTS_TOOL, SEND_MESSAGE_TOOL, SUBAGENT_FORK_TOOL, SUBAGENT_TOOL } from "@/lib/agent/subagents/enabled";
import type { SubagentRef } from "@/lib/agent/subagents/card";
import { toolInterruptAgent, toolListAgents, toolSendMessage, toolSubagent, toolSubagentFork, type SubagentsDeps } from "@/lib/agent/subagents/tool";
import { TODO_WRITE, type TodoItem } from "@/lib/agent/todo-list";
import { toolTodoWrite } from "@/lib/agent/todo-write";
import { toolReadMe, toolShowWidget } from "@/lib/agent/visuals/tools";
import { SKILL_TOOL, toolSkill } from "@/lib/agent/skills/tool";
import { PRESENT_TOOL, toolPresent } from "@/lib/agent/skills/present";
import { READ_ME, SHOW_WIDGET, type VisualWidget } from "@/lib/agent/visuals/widget";
import type { HeldVisualState } from "@/lib/agent/visuals/model-context";
import { READ_WIDGET_CONTEXT, toolReadWidgetContext } from "@/lib/agent/visuals/read-widget-context";
import { ASK_LEN, runAskLen } from "@/lib/assistants/ask-len";
import { CREATE_ASSISTANT, runCreateAssistant } from "@/lib/assistants/create-tool";
import { publishTheme, runSetTheme, SET_THEME } from "@/lib/agent/theme-tools";
import { ownerSaidAddress } from "@/lib/agent/owner-said-address";
import { MESSAGE_AGENT, MESSAGE_LEN, runSendMessage } from "@/lib/assistants/messages/tool";
import { START_CHAT, runStartChat } from "@/lib/agent-chats/children/tool";
import { LIST_CHATS, MESSAGE_CHAT, runListChats, runMessageChat } from "@/lib/agent-chats/peer-messages/tool";
import { PEER_WOKEN_REFUSAL } from "@/lib/agent-chats/peer-messages/policy";
import { ARTIFACT_DATA, PUBLISH_ARTIFACT, artifactEyesScope, runArtifactData, runPublishArtifact } from "@/lib/len-artifacts/tools";
import { lenArtifactsEnabled } from "@/lib/len-artifacts/enabled";
import { lenNeedsOwnersWords, lenWokenRefusal, needsOwnersWords, wokenRefusal } from "@/lib/assistants/messages/woken";
import { PROPOSE_SKILLS, runProposeSkills } from "@/lib/agent/skills/propose-tool";
import { CREATE_AB_VARIANT, runCreateAbVariant } from "@/lib/agent/tools-ab";
import type { ChatRowForSearch } from "@/lib/agent/session-query";
import {
  SESSION_EVENT_READ,
  SESSION_EVENT_SEARCH,
  SESSION_SEARCH,
  toolSessionEventRead,
  toolSessionEventSearch,
  toolSessionSearch,
} from "@/lib/agent/session-query-tools";
import {
  toolPrepararRespuesta,
  toolVerFormularios,
  toolVerMensajes,
  toolVerVisitas,
  type RespuestaPreparada,
  type ResultadosDeps,
} from "@/lib/agent/resultados";
import type { AttachedFile } from "@/lib/projects/chat-files";
import type { PdfPages } from "@/lib/agent/pdf-pages";
import type { ImageForModel } from "@/lib/agent/image-for-model";
import type { ImageRegion } from "@/lib/agent/image-region";
import type { AgentReview } from "@/lib/security-review/review";
import type { Finding } from "@/lib/security-review/types";
import { agentBlockedText, ENDING_FOR_LEN, findingLineForAgent } from "@/lib/security-review/view";

// edit_image: the source image must decode as one of the formats Gemini's
// image edit accepts, and stays under the same 6MB cap the ai-edit-image route
// enforces on its decoded source.
const IMAGE_EDIT_ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const FETCH_IMAGE_MAX_BYTES = 6 * 1024 * 1024;

/** Bytes of an on-page image, fetched SSRF-guarded, as base64. */
export type FetchedImage =
  | { ok: true; base64: string; mimeType: string }
  | { ok: false; error: string };

/** Con qué se archiva el «antes» de un fichero de la carpeta, para deshacer. */
export interface FileVersionNote {
  /** Cómo estaba; `null` si no existía. */
  readonly before: string | null;
  readonly label: string;
  /** `chat` si lo hizo Len; `manual` si fue el dueño (su terminal o el editor). */
  readonly source: "chat" | "manual";
}

export interface AgentDeps {
  /** Len 3.0: isolated deliverable sources. Absent while the feature is off. */
  artifacts?: import("@/lib/artifacts/workspace").ArtifactWorkspace;
  artifactAgent?: import("@/lib/artifacts/tools").ArtifactAgent;
  /** Pieza 3 de Len 2.5: quien CONTESTA las preguntas de `ask_user_question`
   *  dentro del turno (lo pone la ruta cuando el chat lo pide). Devuelve las
   *  respuestas, el descarte del dueño (`QUESTION_DISMISSED`, lote 7-8) o
   *  `null` si no llegaron a tiempo (o el ■). Sin él, la pregunta cierra el
   *  turno, como siempre: así siguen la voz y Len-Bench. */
  askUser?(questions: UserQuestion[]): Promise<AskUserResult>;
  /** The turn's sign of life (the route's silence watchdog): `bash` calls it while a command runs inside its own
   *  timeout, so a long command is not taken for a hang (`lib/agent/terminal/still-working.ts`). */
  stillWorking?(): void;
  /** The turn's stop (the owner's ■, or the silence watchdog): a tool that waits stops waiting. */
  turnSignal?: AbortSignal;
  /** Pieza 7: el modo plan del turno (`lib/agent/plan-mode.ts`). Lo guarda la
   *  ruta; sólo `enter_plan_mode` y `exit_plan_mode` lo cambian. Sin él, el
   *  modo plan no existe y las dos lo dicen. */
  planMode?: { active(): boolean; set(active: boolean): void };
  /** Scheduled tasks (spec local 2026-10-29-tareas-programadas): the project's store and the owner's
   *  plan. Without it, the four tools answer `internal_error`. */
  scheduledTasks?: ScheduledTasksDeps;
  /** Len's subagents (spec local 2026-11-01-subagentes-de-len): the turn's launcher. Without it,
   *  `subagent` answers `subagents_disabled`; a child never has one (depth 1). */
  subagents?: SubagentsDeps;
  /** Pieza 8: el encargo del turno (`lib/agent/goal.ts`). Lo guarda la ruta: la
   *  foto que se escribe al cerrar y la activación del proceso. Sin él, las
   *  tres herramientas dicen que no hay turno abierto. */
  goal?: {
    get(): GoalSnapshot | null;
    activation(): GoalActivation;
    /** La foto nueva y si queda armado, como cada mutación de DeepSeek. */
    commit(next: GoalSnapshot | null, activation: GoalActivation): void;
    /** De quién es el turno: el dueño (o el dueño corrigió el rumbo en él) o la
     *  ronda de un encargo. Que es ronda lo dice SÓLO el servidor. */
    authority(): { kind: "direct-human" } | { kind: "goal-round"; goalId: string; revision: number; round: number } | null;
    newId(): string;
  };
  /** Pieza 5: las filas del chat del proyecto, para buscar en sus charlas
   *  (`session_search`). Sin él, las herramientas lo dicen. */
  chatRows?(projectId: string): Promise<ChatRowForSearch[]>;
  /** Pieza 5: la transcripción de una fila, para `session_event_read`. */
  chatTranscript?(projectId: string, rowId: string): Promise<unknown>;
  /** LA CARPETA (pieza 9 de Len 2.5): los ficheros del proyecto que no son
   *  páginas —`/supabase/`, `/tests/`, `js/`, `css/`, `data/`…—, por ruta.
   *  Opcional: sin él no hay carpeta. */
  projectFiles?(projectId: string): Promise<Record<string, string>>;
  /** Lo que ocupa el proyecto entero en su «disco» (spec local 2026-10-28): páginas, carpeta e historial
   *  de git (lib/files/quota.ts). Sin él, la carpeta cuenta sola. */
  projectUsageBytes?(projectId: string): Promise<number>;
  /** OPEN NPM (spec 2026-10-13): install packages for an app; returns the files to save and notes for Len. */
  installPackages?(files: Readonly<Record<string, string>>, app: AppDeProyecto, request: InstallRequest): Promise<InstallOutcome>;
  /** APPS WEB (spec local 2026-10-07-apps): lo que vale `import.meta.env` en la
   *  app en BORRADOR —las variables de borrador del dueño, la URL de su backend
   *  y su clave PUBLICABLE—, para que los ojos de Len midan la app hablando con
   *  su backend. Opcional: sin él, sólo MODE/DEV/PROD. */
  entornoDeLaApp?(projectId: string): Promise<Record<string, string>>;
  /** LAS VARIABLES DE ENTORNO (spec local 2026-10-10): los nombres del ajuste
   *  del dueño y en qué entornos está cada uno, para el estado del proyecto.
   *  Sin valores. Opcional: sin él, el estado no las nombra. */
  envVarNames?(projectId: string): Promise<Record<string, readonly EnvTarget[]>>;
  /** APPS WEB (plan 03): TypeScript y ESLint sobre la app, en su hilo y con
   *  tope (`lib/apps/checker/check-app.ts`). `null` si no llegó, falló o la
   *  sustituyó otra con el mismo `supersedes`. Sin él, tras escribir sólo se
   *  dice lo que no compila. */
  checkApp?(
    files: Readonly<Record<string, string>>,
    catalogo: string,
    o?: { readonly supersedes?: object },
  ): Promise<CheckResult | null>;
  /** APPS WEB (plan 02): el paquete de producción, para `npm run build`
   *  (`lib/apps/bundler/bundle-app.ts`), con su `import.meta.env` si lo hay.
   *  `null` si el empaquetador no contestó. */
  buildApp?(
    files: Readonly<Record<string, string>>,
    app: AppDeProyecto,
    o?: { readonly entorno?: Readonly<Record<string, string>> },
  ): Promise<AppBundle | null>;
  /** APPS WEB (plan 04): las pruebas de la app, corridas en el Chromium de los
   *  ojos (`lib/apps/tests/run-tests.ts`), para `npm test`. `null` si no se pudo. */
  testApp?(
    files: Readonly<Record<string, string>>,
    app: AppDeProyecto,
    o: {
      readonly filters: readonly string[];
      readonly testNamePattern?: string;
      readonly deadlineMs: number;
      readonly entorno?: Readonly<Record<string, string>>;
      /** El comando se abortó (`timeout N npm test`): que paren. */
      readonly signal?: AbortSignal;
    },
  ): Promise<TestRun | null>;
  /** Guardar uno, archivando antes su «antes» (`projectFileVersions`). */
  saveProjectFile?(projectId: string, path: string, content: string, version: FileVersionNote): Promise<{ versionPrevia: string | null }>;
  /** Borrar uno, archivando lo que tenía. */
  deleteProjectFile?(projectId: string, path: string, version: FileVersionNote): Promise<{ versionPrevia: string | null }>;
  /** La URL y la clave publicable del backend del proyecto, para el ESTADO;
   *  lo da de alta si aún no tiene (sin crear la base). `null` si este
   *  servidor no tiene el clúster de las páginas. */
  supabaseProject?(projectId: string): Promise<{ url: string; publishableKey: string } | null>;
  /** `supabase …` en la terminal de Len: la CLI de Supabase contra el backend
   *  del proyecto (`lib/backend/cli.ts`). `ficheros`: los de `/supabase/` tal
   *  como están en la terminal; `escribir`: los que crea (`migration new`).
   *  `signal`: el del comando, que se aborta si el comando pasa de su tiempo. */
  supabaseCli?(
    projectId: string,
    args: readonly string[],
    ficheros: Readonly<Record<string, string>>,
    o?: { readonly signal?: AbortSignal },
  ): Promise<{ stdout: string; stderr: string; exitCode: number; escribir?: Record<string, string>; borrar?: string[] }>;
  /** STRIPE (spec local 2026-10-21-stripe-integration): `stripe …` in the terminals, with the
   *  project's key, which never reaches Len (`lib/stripe/cli/real.ts`). */
  stripeCli?(
    projectId: string,
    args: readonly string[],
    o?: { readonly signal?: AbortSignal; readonly readLive?: boolean; readonly stdin?: string },
  ): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  /** GIT (spec local 2026-10-15-git-for-len): `git …` in the terminals, over the project's
   *  repository (`lib/git/service.ts`). `write`: what the command changes in the working tree. */
  gitCli?(p: {
    projectId: string;
    ownerId: string;
    personId: string;
    args: readonly string[];
    cwd: string;
    files: Readonly<Record<string, string>>;
    /** Why the terminal won't delete a file, or null (`lib/agent/terminal/deletion-rule.ts`). */
    undeletable?: (absolutePath: string) => string | null;
  }): Promise<{ stdout: string; stderr: string; exitCode: number; write?: Readonly<Record<string, string | null>> }>;
  /** GITHUB (spec local 2026-10-28-ficheros-al-nivel-de-claude-code, §9): `gh …` with the owner's GitHub App
   *  (`lib/gh/real.ts`); the token never leaves the server. */
  ghCli?(p: {
    projectId: string;
    ownerId: string;
    personId: string;
    canEdit: boolean;
    args: readonly string[];
    cwd: string;
    files: Readonly<Record<string, string>>;
  }): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  /** GIT: whether the project's repository has a remote (bash then carries Claude Code's push and PR protocol). */
  gitHasRemote?(projectId: string): Promise<boolean>;
  /** GIT: Claude Code's git status block for the start of a turn; null if git can't answer. */
  gitStatusForTurn?(p: { projectId: string; ownerId: string; personId: string; loadFiles: () => Promise<Record<string, string>> }): Promise<string | null>;
  /** EDGE FUNCTIONS (spec local 2026-10-11): `curl` a las funciones del
   *  proyecto desde la terminal (siempre al borrador). `null` sin motor. */
  functionsCurl?(projectId: string): Promise<FunctionsCurl | null>;
  /** SHOPIFY (spec local 2026-10-22-shopify-storefront, §6.2): `curl` to the connected store's
   *  Storefront API from the terminal. `null` with Shopify off or no store. */
  shopifyCurl?(projectId: string): Promise<FunctionsCurl | null>;
  /** EDGE FUNCTIONS: tras escribir en /supabase/functions/** o config.toml,
   *  despliega el borrador y devuelve lo que no compila. Sin él, nada. */
  functionsAfterWrite?(projectId: string, written: readonly string[]): Promise<Diagnostico[]>;
  /** PROJECT EMAIL: after writing supabase/config.toml or a template, what would break a sign-in email. */
  authTemplatesAfterWrite?(projectId: string, written: readonly string[]): Promise<Diagnostico[]>;
  /** EDGE FUNCTIONS: las del borrador y las de producción, para el ESTADO. */
  edgeFunctions?(projectId: string): Promise<{ draft: string[]; live: string[]; draftUrl: string; secrets: { draft: string[]; live: string[] } } | null>;
  /** STRIPE (spec local 2026-10-21-stripe-integration, §6.8): for PROJECT STATE. null = no Stripe here or none yet. */
  stripeState?(projectId: string): Promise<StripeStateForLen | null>;
  /** PROJECT EMAIL (spec local 2026-10-22-email-integration, 6.8): for PROJECT STATE and the email tools. null = email off. */
  emailState?(projectId: string): Promise<EmailStateForLen | null>;
  /** SHOPIFY (spec local 2026-10-22-shopify-storefront, §6.1): read the user's store and save it for the project. */
  connectShopifyStore?(projectId: string, domain: string, personId: string | null): Promise<ConnectStoreResult>;
  /** SHOPIFY (§6.7): for PROJECT STATE. null = Shopify off or no store. */
  shopifyState?(projectId: string): Promise<ShopifyStateForLen | null>;
  /** Los NOMBRES de los secretos de las funciones, por entorno (`request_secrets`
   *  los lee para contestar). null = sin funciones en este servidor. */
  functionSecretNames?(projectId: string): Promise<{ draft: string[]; live: string[] } | null>;
  /** EDGE FUNCTIONS: las llamadas del borrador desde `since`, en el texto de
   *  `edge_function_calls` (use_page, view_page). `null` si no hubo. */
  edgeFunctionCalls?(projectId: string, since: Date): Promise<string | null>;
  // ⚰️ `almacenesDelProyecto`, `aplicarAlmacen` y `avisoDeCuota`: los almacenes
  // `data-ol-stores` como ficheros de /datos, retirados el 2026-10-04 (los datos
  // de una página van a su backend de Supabase).
  /** H3 — lo que Len sabe de la PERSONA (`users.agentMemory`), para leerlo como
   *  `~/.len/LEN.md` (plans/len-md). Opcional: sin él, el fichero sale vacío. */
  leerMemoriaDelDueno?(userId: string): Promise<string | null>;
  /** plans/len-md — escribe ENTERO el `~/.len/LEN.md` de la persona. */
  setPersonalLenMd?(userId: string, text: string | null): Promise<boolean>;
  /** THE PERSON'S OWN ASSISTANT's memory, `~/.assistant/MEMORY.md` (spec local 2026-11-06-asistente-propio, §6.1). */
  assistantMemory?: {
    read(assistantId: string): Promise<string | null>;
    save(assistantId: string, text: string): Promise<boolean>;
  };
  /** What an agent's customers may be told, `~/.assistant/CUSTOMERS.md` (spec local 2026-11-19-agentes-para-todos, §6.7). */
  assistantCustomers?: {
    read(assistantId: string): Promise<string | null>;
    save(assistantId: string, text: string): Promise<boolean>;
  };
  /** plans/len-md — las notas de `/.len/memory` (lib/agent/memory/store.ts). */
  memoryNotes?: {
    list(projectId: string): Promise<ReadonlyArray<MemoryNote & { readonly updatedAt: Date }>>;
    upsert(projectId: string, note: MemoryNote, authorId: string | null): Promise<{ before: string | null }>;
    remove(projectId: string, name: string): Promise<{ before: string | null }>;
  };
  /** The skills of `/.len/skills` and `~/.len/skills` (lib/agent/skills/store.ts). `ownerId` is the
   *  project for `project` and the person who speaks for `personal`. */
  /** «Crear» cards (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): what already exists in OpenLen and the
   *  person's installed tools, carried by the `tool-suggestions` skill. */
  suggestionCatalog?: () => Promise<string>;
  /** The speaker's installed tools' operations (`mcp__<server>__<operation>`, lib/tools/mcp/operations.ts, spec local
   *  2026-11-04-herramientas-hechas-por-len §4.7); present only on a turn that declared some. */
  toolOperations?: { call(name: string, args: Record<string, unknown>): Promise<ToolOutcome> };
  /** The speaker's MCP connectors (spec local 2026-11-06-conectores-mcp, §5.5): their tools (`routes`, the same
   *  `mcp__` namespace as the operations above) and DeepSeek's three resource tools; present only when declared. */
  connectors?: {
    readonly routes: ReadonlyMap<string, unknown>;
    call(name: string, args: Record<string, unknown>): Promise<ToolOutcome>;
    resource(name: string, args: Record<string, unknown>): Promise<ToolOutcome>;
  };
  /** The speaker's ~/.len/mcp.json (spec local 2026-11-06-conectores-mcp, §5.1): read as text, saved through
   *  `saveLenMcpConfig` (validation, approvals, the card). Absent with the connectors off. */
  mcpConfigStore?: {
    read(personId: string): Promise<string>;
    save(personId: string, text: string): Promise<import("@/lib/mcp-connectors/len-file").LenFileSaved>;
  };
  /** What `propose_action` writes and reads (lib/tools/cards/propose.ts); present only when the card is offered. */
  toolCards?: import("@/lib/tools/cards/propose").ProposeDeps;
  skillStore?: {
    list(scope: SkillScope, ownerId: string): Promise<readonly StoredSkill[]>;
    upsert(scope: SkillScope, ownerId: string, name: string, text: string, authorId: string | null): Promise<{ before: string | null }>;
    remove(scope: SkillScope, ownerId: string, name: string): Promise<{ before: string | null }>;
  };
  /** The subagent types of /.len/agents and ~/.len/agents (spec local 2026-11-01-subagentes-de-len, §6), like the skills. */
  agentStore?: {
    list(scope: SkillScope, ownerId: string): Promise<readonly { name: string; text: string; updatedAt: Date }[]>;
    upsert(scope: SkillScope, ownerId: string, name: string, text: string, authorId: string | null): Promise<{ before: string | null }>;
    remove(scope: SkillScope, ownerId: string, name: string): Promise<{ before: string | null }>;
  };
  /** Len sabe de tus resultados (plans/len-resultados/): visitas, formularios y
   *  mensajes, contados por el servidor. Opcional: sin él las herramientas lo dicen. */
  resultados?: ResultadosDeps;
  /** F2 · buscar y leer en internet (`lib/agent/web/buscar.ts`). Opcional: sin
   *  él, `web_search` y `web_fetch` lo dicen. */
  web?: WebDeps;
  /** `image_search`: Wikimedia Commons, our storage for the copies, and the small images Len sees. */
  commons?: CommonsDeps;
  /** `search_places`: Serper Maps + 6 h cache + 0.2-credit ledger billing (spec 2026-12-02). */
  places?: PlacesDeps;
  /** The bytes of a file the user attached; `null` if they can't be had. */
  readAttachment?: (file: AttachedFile) => Promise<Uint8Array | null>;
  /** `present` (spec local 2026-10-26-len-skills): stores a delivered file, answers its URL. */
  storeDeliverable?(projectId: string, turnId: string, name: string, bytes: Uint8Array, contentType: string): Promise<{ url: string }>;
  /** `present`: writes what it delivered to the index the phone's «Entregado» reads (spec local 2026-10-31-len-movil, §5.3). */
  indexDeliveries?(projectId: string, turnId: string, files: readonly DeliveredFile[]): Promise<void>;
  /** A PDF's pages as images (`renderPdfPages`); a double in the tests. */
  pdfPages?: (pdf: Uint8Array, range: { first: number; last: number } | null) => Promise<PdfPages>;
  /** An image, as `Read` shows it (`lib/agent/image-for-model.ts`), cut to Kimi Code's `region` first
   *  when one comes; a double in the tests. */
  imageForModel?: (bytes: Uint8Array, opts?: { readonly region?: ImageRegion }) => Promise<ImageForModel>;
  loadProject(projectId: string, userId: string): Promise<{
    data: ProjectData;
    title: string;
    subdomain: string | null;
    publishedAt: Date | null;
    userBrief: string | null;
    /** El brief con el que nació la página. Alimenta la etapa de IMÁGENES de
     *  `preparePage`, que sin él se salta entera. */
    brief?: string | null;
  } | null>;
  /** I4 — recibe una FUNCIÓN, que se corre sobre el `data` de la fila DENTRO
   *  del compare-and-swap y puede correrse dos veces. Ver
   *  `lib/projects/escribir-data.ts` y `PersistPageDeps.saveProjectData`, que
   *  es la misma forma: lo que antes viajaba era un blob leído antes de
   *  decidir, y escribirlo devolvía el resto del proyecto a aquella lectura. */
  saveProjectData(
    projectId: string,
    userId: string,
    aplicar: (actual: ProjectData) => ProjectData,
  ): Promise<void>;
  // ⚰️ `redesignDocument` — el rediseño con un segundo modelo — se fue con
  // `redisenar_pagina` (Len 2.0: un Write lo hace sin segundo modelo).
  /** Devuelve el id de la fila archivada, o `null` si no se archivó nada. Ese
   *  id es la dirección del Deshacer del Chat — ver `versionPrevia`. */
  snapshotVersion(args: {
    projectId: string;
    html: string;
    label: string;
    source: string;
    page: string | null;
    isBaseline?: boolean;
  }): Promise<string | null>;
  provisionOwnerChat(
    projectId: string,
    userId: string,
    opts: { email: string | null; displayName: string },
  ): Promise<void>;
  /** `hasUnpublishedChanges` del proyecto, leído DESPUÉS de escribir: la misma
   *  decisión que pinta la franja de la Bandeja. `toggle_module` lo usa para
   *  no decir «ya lo ven» cuando la página publicada todavía no lo tiene. */
  cambiosSinPublicar(projectId: string, userId: string): Promise<boolean>;
  /** This project's uploaded audio assets — the only tracks poner_musica
   *  may point the page music player at (never external URLs). */
  listAudioAssets(projectId: string): Promise<{ url: string; name: string }[]>;
  /** The "Imágenes by OpenLen" curated-photo catalog manifest, raw and
   *  unvalidated — find_photo runs it through searchCuratedPhotos. */
  fetchImageManifest(): Promise<unknown>;
  /** EL DERECHO A PREGUNTAR — `view_page`. Contesta una pregunta sobre el
   *  documento con DATOS, no con un veredicto: `medir` desde Chromium (gratis)
   *  y `describir` desde el papel con visión (cuesta).
   *
   *  Opcional a propósito: sin ella la herramienta responde que no está
   *  disponible en vez de reventar, y un llamador que no la inyecte —los dobles
   *  de prueba, por ejemplo— no arranca un navegador por sorpresa. */
  observarPagina?(input: {
    html: string;
    tipo: "medir";
    pregunta: string;
    zona?: string;
    /** El contexto con el que se hornea lo que se MIDE, para que sea el mismo
     *  documento que el lienzo le enseña al usuario. Ver `MiradaParams.vista`. */
    vista?: ContextoDeVista | null;
    /** A tool: measured with its bridge (`MiradaParams.toolBridge`). */
    toolBridge?: import("@/lib/tools/bridge/eyes").EyesCaller;
    /** An agent tool's published sibling files (`/app.js` → content). */
    releaseFiles?: Readonly<Record<string, string>>;
    /** Its binary files (images, fonts, sounds) as bytes. */
    releaseBinaries?: Readonly<Record<string, Uint8Array>>;
  }): Promise<{ respuesta: string } | null>;
  /** USAR LA PÁGINA — `use_page` (H9). Una visita en Chromium con los pasos
   *  que da Len; devuelve HECHOS de cada paso, no un veredicto. Opcional por lo
   *  mismo que `observarPagina`: quien no la cablea no arranca un navegador por
   *  sorpresa, y la herramienta dice que no está disponible. */
  usarPagina?(input: {
    html: string;
    pasos: readonly PasoDeUso[];
    ruta: string;
    vista?: ContextoDeVista | null;
    signedInAs?: SignedInAs | null;
    /** La pestaña del turno; sin ella, cada visita abre y cierra la suya. */
    tab?: BrowserTabHolder;
    newVisit?: boolean;
    /** El tamaño de la pestaña en esta visita (`view_page viewport`); sin él, escritorio. */
    viewport?: "mobile" | "desktop";
    /** A tool's bridge in the eyes (spec local 2026-11-04-herramientas-hechas-por-len, §4.4; or an agent's tool, §5). */
    toolBridge?: import("@/lib/tools/bridge/eyes").EyesCaller;
    /** An agent tool's published sibling files (`/app.js` → content). */
    releaseFiles?: Readonly<Record<string, string>>;
    /** Its binary files (images, fonts, sounds) as bytes. */
    releaseBinaries?: Readonly<Record<string, Uint8Array>>;
    /** `installed: true`: the installed tool's private host. */
    installedUrl?: string;
    /** `use_page record: true`: a GIF of the visit for the owner (Claude in Chrome's `gif_creator`). */
    record?: boolean;
  }): Promise<{ informe: string; images?: readonly InlineImage[]; noChange?: boolean; recording?: InlineImage }>;
  /** Loads one of this turn's maker's published artifacts for `view_page` / `use_page` with `artifact` (spec local
   *  2026-11-22-artifacts-de-len, §7). Absent → loads from Postgres + toolReleases. */
  loadLenArtifactForEyes?(scope: import("@/lib/len-artifacts/store").LenArtifactScope, slug: string): Promise<{
    tool: { id: string; slug: string; title: string; releaseSha: string };
    html: string;
    files: Record<string, string>;
    binaries?: Record<string, Uint8Array>;
    docs: import("@/lib/len-artifacts/store").LenArtifactDoc[];
  } | null>;
  /** `use_page` con `sign_in_as`: abre una sesión de verdad del backend de
   *  la página como uno de sus usuarios (lib/backend/auth/visit-session.ts), y
   *  la clave donde supabase-js la busca. `null` si no hay backend al que entrar. */
  signInForVisit?(projectId: string, who: string): Promise<{ storageKey: string; result: VisitSignIn } | null>;
  /** Lo que publicar haría con los datos (spec local 2026-10-09), ensayado en
   *  producción. null = sin backend. */
  previewDataChanges?(projectId: string): Promise<DataChangesPreview | null>;
  /** EDGE FUNCTIONS (spec local 2026-10-11): lo que publicar haría con las
   *  funciones —compilarlas para producción, y los secretos que les faltan
   *  allí—, sin hacerlo. null = sin funciones (o sin motor). */
  previewFunctionsRelease?(projectId: string): Promise<FunctionsReleasePreview | null>;
  /** STRIPE (spec local 2026-10-21-stripe-integration, §6.4): what publishing would copy to live mode, without copying. */
  previewStripeRelease?(projectId: string, liveFunctions: readonly string[]): Promise<StripeReleasePreview>;
  /** LA REVISIÓN DE SEGURIDAD (spec local 2026-10-15): la del proyecto tal como
   *  está, esperada hasta 155 s. `null` = apagada o sin proyecto. */
  securityReview?(projectId: string, locale: string): Promise<AgentReview | null>;
  /** What this project's people are known to have given or already published, for `factsToCheck` (`lib/projects/fact-sources.ts`). */
  factSources?(projectId: string): Promise<readonly string[]>;
  /** Download an on-page image as base64 — SSRF-guarded (validateUrl, same as
   *  the proxy-image route) + capped + MIME-allowlisted. edit_image only
   *  ever passes a URL it already found verbatim in the current document. */
  fetchImage(url: string): Promise<FetchedImage>;
  /** Store edited bytes as a project asset; returns the new asset URL to swap
   *  into the page. Reuses the same storage core as the assets upload route. */
  uploadAsset(
    projectId: string,
    bytes: Buffer,
    mime: string,
    name: string,
  ): Promise<{ url: string }>;
  /** Run the Nano Banana instruction edit — the extracted image-edit core,
   *  bound to the given userId for the debit-on-success charge. */
  editImage(userId: string, input: ImageEditInput): Promise<ImageEditResult>;
  /** Persist the project's userBrief verbatim (recordar_preferencia's only
   *  write path) — realDeps wires this to setProjectUserBrief. Returns false
   *  when the project isn't the caller's (mirrors that function's contract). */
  setUserBrief(projectId: string, userId: string, value: string): Promise<boolean>;
  /** F5 · el título del proyecto, con el mismo `renameProject` de
   *  `PATCH /api/projects/[id]`. Lo usa `/ajustes/proyecto.json` de la terminal. */
  renombrarProyecto?(projectId: string, userId: string, title: string): Promise<boolean>;
  // ⚰️ Aquí vivía `fetchSheetRows`, la lectura del Google Sheet de
  // `conectar_datos_vivos`. Se fue con «datos vivos» en Len 2.1 (2026-09-30).
  /** Los puntos de guardado de ESTA página, del más nuevo al más viejo — el
   *  mismo `listVersions` que lee el panel de Versiones. `undo_last_change`
   *  es su único llamador aquí: los snapshots ya existían, lo que faltaba era
   *  que el Agente pudiera llegar a ellos. */
  listVersions(
    projectId: string,
    userId: string,
    page: string | null,
  ): Promise<{ id: string; label: string; source?: string }[]>;
  /** UNA APP (F3): deshace el último turno registrado entero, con el deshacer
   *  de F2 (`lib/projects/deshacer-turno.ts`): todo o nada, y nada si el dueño
   *  tocó después lo mismo. `sin_turno` = no hay ninguno que deshacer.
   *  Opcional: sin ella, la herramienta lo dice. */
  deshacerTurnoAnterior?(
    projectId: string,
    userId: string,
    /** La fila del turno que lo pide: sólo se deshace un turno de su chat. */
    chatRowId?: string,
  ): Promise<ResultadoDeDeshacer | { readonly ok: false; readonly motivo: "sin_turno" }>;
  /** El documento guardado en ESA versión. Lo necesita `undo_last_change`
   *  para deshacer lo de Len sobre lo que hay ahora sin llevarse lo que el
   *  dueño editó después (H06). Opcional: sin ella, la herramienta restaura
   *  como antes. */
  versionHtml?(projectId: string, userId: string, versionId: string): Promise<string | null>;
  /** Devuelve la página a ese punto de guardado y escribe el proyecto. `null`
   *  cuando la versión no existe o no es del dueño.
   *
   *  `versionPrevia` es la fila que archiva el estado de ANTES de restaurar —la
   *  que hace que restaurar sea, a su vez, deshacible desde el Chat.
   *
   *  `escritura`: cuando Len deshace SU cambio, la restauración queda como
   *  escritura suya (`source: "chat"`). Ver `toolRevertirUltimoCambio`. */
  restoreVersion(
    projectId: string,
    userId: string,
    versionId: string,
    escritura?: { source: "chat"; label: string },
  ): Promise<{ html: string; versionPrevia: string | null } | null>;
}

// public/openlen-images/manifest.json is a build-committed static file (see
// scripts/openlen-images/process.ts) — its src.* URLs already point at R2
// (images.openlen.com), only the manifest JSON itself ships locally. deploy.ps1
// copies public/ into .next/standalone/public/ for the self-hosted runtime
// (infra/scripts/deploy.ps1 step 3), so process.cwd()-relative disk read
// resolves correctly in both dev and prod without an app base-URL env var. A
// network self-fetch would
// need one more moving part (the app's own origin) for zero benefit, since the
// file never changes per-request. Cached in-process for 10 min so a burst of
// find_photo calls in one chat turn doesn't re-read+re-parse the JSON.
const IMAGE_MANIFEST_TTL_MS = 10 * 60 * 1000;
let imageManifestCache: { data: unknown; expiresAt: number } | null = null;

async function readImageManifest(): Promise<unknown> {
  const now = Date.now();
  if (imageManifestCache && imageManifestCache.expiresAt > now) {
    return imageManifestCache.data;
  }
  const raw = await readFile(
    join(process.cwd(), "public", "openlen-images", "manifest.json"),
    "utf8",
  );
  const data = JSON.parse(raw) as unknown;
  imageManifestCache = { data, expiresAt: now + IMAGE_MANIFEST_TTL_MS };
  return data;
}

/** Lo que lanza el guardado cuando la fila se movió y no se pudo fusionar. Una
 *  constante y no una cadena en línea: el arnés de evals inyecta este MISMO
 *  fallo para medir qué hace Len cuando guardar choca (X5 de la auditoría del
 *  2026-09-22), y una copia de la frase dejaría de ser el mismo fallo en cuanto
 *  alguien tocara ésta. */
export const CONFLICTO_AL_GUARDAR =
  "the page changed while it was being saved and couldn't be merged; try again";

/**
 * 🔴 H12-a · EL MISMO CONFLICTO OTRA VEZ YA NO DICE «VUELVE A INTENTARLO».
 *
 * La primera vez el consejo es bueno: casi siempre es otra escritura que se
 * cruzó un instante. La segunda seguida ya no lo es, y el error lo seguía
 * diciendo: en la batería completa del 2026-09-22, C22 escribió cinco veces,
 * cambiando de herramienta en cada una —así que la guarda de repetición, que
 * exige argumentos idénticos, no la veía—, contra un conflicto que no iba a
 * ceder. El error dice qué ya se probó y qué hacer distinto, que es la forma
 * de Claude Code.
 *
 * Y NOMBRA LO QUE NO SIRVE. Con la primera redacción, C22 bajó de cinco
 * escrituras a tres, pero 2 de 3 corridas releían la página y probaban con otra
 * herramienta: el remedio de OTRO choque (el del documento que cambió entre la
 * lectura y la escritura, que sí se arregla releyendo). Éste no depende de lo
 * que se envía.
 *
 * 🔴 Y EL MENSAJE SOLO NO BASTÓ: nombrando lo que no sirve, C22 siguió en 2 de
 * 3. Así que aquí sí se corta, cosa que Claude Code no hace: cada vuelta de
 * este turno le cuesta créditos al dueño, y una escritura más no puede salir
 * bien. El resultado lleva `guardarSinSalida` y el bucle cierra (ver
 * `CONFLICTO_SIN_SALIDA` en loop.ts).
 *
 * ⚠️ Y NO AFIRMA LA CAUSA (revisión pre-deploy del 2026-09-22). Decía «otra
 * escritura está cambiando la página a la vez», y el único caso de producción
 * con choques seguidos (15/09) fue un fallo nuestro del compare-and-swap. Se
 * dice el hecho, las causas posibles y qué hacer; cuál fue, no se sabe.
 */
export const conflictoRepetido = (veces: number) =>
  `the page changed again while it was being saved: ${veces} attempts in a row in this turn collided, so retrying doesn't fix it — not rereading the page, not switching tools, not sending another change: the collision doesn't depend on what you send. Don't attempt another save during this turn: let the user know it couldn't be saved and what was left undone. We don't know the cause —the page open in another tab or in the editor, another save at the same time, or a fault of ours—: don't claim which.`;

/**
 * `debit` es el cobro de lo que las herramientas cobran APARTE del modelo
 * —buscar en la web, editar una imagen—. La ruta del Agente pasa uno que además
 * lo cuenta, para que el cierre del turno diga lo que de verdad se cobró (N42:
 * un turno con búsquedas decía «1,46 créditos» y costó 5,96).
 */
/** El «antes» de un fichero de la carpeta, archivado. `null` si no se pudo:
 *  el cambio sigue, pero sin versión no hay deshacer y el turno no lo ofrece. */
async function archivarAntes(projectId: string, path: string, version: FileVersionNote): Promise<string | null> {
  try {
    const { archiveFileVersion } = await import("@/lib/projects/file-versions");
    return await archiveFileVersion({ projectId, path, content: version.before, label: version.label, source: version.source });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[agente] no se pudo archivar el «antes» de ${path}`, err);
    return null;
  }
}

/** Lo que cobra una herramienta aparte del modelo, con su uso para el libro de
 *  gasto (lib/credit-ledger.ts): qué proveedor y cuántas unidades. */
export type ToolCharge = (userId: string, centicredits: number, use: LedgerUse) => Promise<unknown>;

/** Sin cobro propio (p. ej. la revisión de seguridad, que sólo lee), una fila
 *  `agent_tool` sin proyecto: quien lo sepa, que pase el suyo. */
const chargeToolToLedger: ToolCharge = (userId, centicredits, use) =>
  chargeCredits(userId, centicredits, { surface: "agent_tool", outcome: "ok", listCenticredits: centicredits, uses: [use] });

export function realDeps(debit: ToolCharge = chargeToolToLedger, o: { readonly cheapSearch?: boolean } = {}): AgentDeps {
  return {
    // F2 · la web: la de prueba en Len-Bench, Exa y `fetchRaw` fuera de él.
    // Lo buscado de verdad se cobra aparte del turno, como editar una imagen.
    web: webDelServidor(debit, o),
    commons: commonsDelServidor(),
    places: serverPlacesDeps(debit),
    // LA CARPETA (lib/backend/files.ts): import perezoso, es server-only. Cada
    // cambio archiva su «antes» para deshacer; si archivar falla, el cambio
    // se guarda igual y el turno no ofrecerá deshacerlo (`versionPrevia` nulo).
    // Pieza 5: el chat del proyecto, para buscar en sus charlas. Perezoso, como
    // la carpeta: `lib/projects/chat` arrastra la base.
    async chatRows(projectId) {
      const { filasParaBuscar } = await import("@/lib/projects/chat");
      return filasParaBuscar(projectId);
    },
    async chatTranscript(projectId, rowId) {
      const { transcripcionDeLaFila } = await import("@/lib/projects/chat");
      return transcripcionDeLaFila(projectId, rowId);
    },
    async projectFiles(projectId) {
      const { listProjectFiles } = await import("@/lib/backend/files");
      return listProjectFiles(projectId);
    },
    async projectUsageBytes(projectId) {
      const { projectUsageBytes } = await import("@/lib/files/quota");
      return projectUsageBytes(projectId);
    },
    async entornoDeLaApp(projectId) {
      const { entornoPublicoDeLaApp } = await import("@/lib/apps/entorno");
      return entornoPublicoDeLaApp(projectId, "draft");
    },
    async envVarNames(projectId) {
      const { envVarNames } = await import("@/lib/apps/env/store");
      return envVarNames(projectId);
    },
    async checkApp(files, catalogo, o) {
      const { checkAppInWorker } = await import("@/lib/apps/checker/check-app");
      return checkAppInWorker({ files, catalogo, ...(o?.supersedes ? { supersedes: o.supersedes } : {}) });
    },
    async installPackages(files, app, request) {
      const { installForApp } = await import("@/lib/apps/npm/install");
      const { defaultModuleStore } = await import("@/lib/apps/npm/store");
      return installForApp({ files, app, request, deps: { fetch, now: () => new Date(), store: defaultModuleStore() } });
    },
    async buildApp(files, app, o) {
      const { bundleApp } = await import("@/lib/apps/bundler/bundle-app");
      return bundleApp({ carpeta: files, app, ...(o?.entorno ? { entorno: o.entorno } : {}), modo: "produccion" });
    },
    async testApp(files, app, o) {
      const { runAppTests } = await import("@/lib/apps/tests/run-tests");
      return runAppTests({
        carpeta: files,
        app,
        filters: o.filters,
        deadlineMs: o.deadlineMs,
        ...(o.testNamePattern ? { testNamePattern: o.testNamePattern } : {}),
        ...(o.entorno ? { entorno: o.entorno } : {}),
        ...(o.signal ? { signal: o.signal } : {}),
      }).catch(() => null);
    },
    async saveProjectFile(projectId, path, content, version) {
      const { saveProjectFile } = await import("@/lib/backend/files");
      const versionPrevia = await archivarAntes(projectId, path, version);
      await saveProjectFile(projectId, path, content);
      return { versionPrevia };
    },
    async deleteProjectFile(projectId, path, version) {
      const { deleteProjectFile } = await import("@/lib/backend/files");
      const versionPrevia = await archivarAntes(projectId, path, version);
      await deleteProjectFile(projectId, path);
      return { versionPrevia };
    },
    async supabaseCli(projectId, args, ficheros, o) {
      const { runSupabaseCli } = await import("@/lib/backend/cli");
      return runSupabaseCli(projectId, args, ficheros, o);
    },
    async gitCli(p) {
      const { gitCli } = await import("@/lib/git/service");
      return gitCli(p);
    },
    async ghCli(p) {
      const { ghCliFor } = await import("@/lib/gh/real");
      return ghCliFor(p);
    },
    async stripeCli(projectId, args, o) {
      const { runStripeCliFor } = await import("@/lib/stripe/cli/real");
      return runStripeCliFor(projectId, args, o);
    },
    async gitHasRemote(projectId) {
      const { projectHasRemote } = await import("@/lib/git/service");
      return projectHasRemote(projectId);
    },
    async gitStatusForTurn(p) {
      const { gitStatusForTurn } = await import("@/lib/git/service");
      return gitStatusForTurn(p);
    },
    async functionsCurl(projectId) {
      const { functionsCurlFor } = await import("@/lib/functions/curl");
      return functionsCurlFor(projectId);
    },
    async shopifyCurl(projectId) {
      const { shopifyCurlFor } = await import("@/lib/shopify/curl");
      return shopifyCurlFor(projectId);
    },
    async functionsAfterWrite(projectId, written) {
      const { draftDeployAfterWrite } = await import("@/lib/functions/deploy");
      return draftDeployAfterWrite(projectId, written);
    },
    async authTemplatesAfterWrite(projectId, written) {
      const [{ authTemplateDiagnostics }, { listProjectFiles }] = await Promise.all([import("@/lib/project-email/auth-templates"), import("@/lib/backend/files")]);
      return authTemplateDiagnostics(written, await listProjectFiles(projectId, "/supabase/"));
    },
    async edgeFunctions(projectId) {
      const { edgeFunctionsState } = await import("@/lib/functions/state");
      return edgeFunctionsState(projectId);
    },
    async stripeState(projectId) {
      const { stripeEnabled } = await import("@/lib/stripe/enabled");
      if (!stripeEnabled()) return null;
      const { stripeStateFor } = await import("@/lib/stripe/state");
      return stripeStateFor(projectId);
    },
    async emailState(projectId) {
      const { emailEnabledIn } = await import("@/lib/project-email/enabled");
      if (!emailEnabledIn()) return null;
      const { emailStateFor } = await import("@/lib/project-email/state");
      return emailStateFor(projectId);
    },
    async connectShopifyStore(projectId, domain, personId) {
      const [{ connectStore }, { realConnectDeps }] = await Promise.all([import("@/lib/shopify/connect"), import("@/lib/shopify/real")]);
      return connectStore(projectId, domain, personId, realConnectDeps());
    },
    async shopifyState(projectId) {
      const { shopifyStateFor } = await import("@/lib/shopify/state");
      return shopifyStateFor(projectId);
    },
    async functionSecretNames(projectId) {
      const { functionSecretNames } = await import("@/lib/functions/secrets-real");
      return functionSecretNames(projectId);
    },
    async edgeFunctionCalls(projectId, since) {
      const { functionsEnabled } = await import("@/lib/functions/engines");
      if (!functionsEnabled()) return null;
      // La última llamada de la visita se anota al cerrar su cuerpo: se espera (con tope).
      const { inflightCalls } = await import("@/lib/functions/inflight");
      await inflightCalls().settled(projectId, "draft", 2_000);
      const { recentInvocations } = await import("@/lib/functions/invocations-pg");
      const { functionCallsReport } = await import("@/lib/functions/invocation-report");
      return functionCallsReport(await recentInvocations(projectId, "draft", since));
    },
    async supabaseProject(projectId) {
      const { backendConfigured } = await import("@/lib/backend/pg");
      if (!backendConfigured()) return null;
      const { ensureBackend, projectUrl } = await import("@/lib/backend/registry");
      const rec = await ensureBackend(projectId);
      return { url: projectUrl(rec.ref), publishableKey: rec.publishableKey };
    },
    async previewDataChanges(projectId) {
      const { backendConfigured } = await import("@/lib/backend/pg");
      if (!backendConfigured()) return null;
      const { previewDataChanges } = await import("@/lib/backend/data-changes");
      return previewDataChanges(projectId, { rehearse: true });
    },
    async previewFunctionsRelease(projectId) {
      const { previewFunctionsForPublish } = await import("@/lib/functions/publish");
      return previewFunctionsForPublish(projectId);
    },
    async previewStripeRelease(projectId, liveFunctions) {
      const { previewStripeForPublish } = await import("@/lib/stripe/preview");
      return previewStripeForPublish(projectId, liveFunctions);
    },
    async securityReview(projectId, locale) {
      const { securityReviewer } = await import("@/lib/security-review/real");
      return securityReviewer().forAgent(projectId, locale);
    },
    async factSources(projectId) {
      const { factSources } = await import("@/lib/projects/fact-sources");
      return factSources(projectId);
    },
    async signInForVisit(projectId, who) {
      const { backendConfigured } = await import("@/lib/backend/pg");
      if (!backendConfigured()) return null;
      const { backendProjectFor, ensureEnvironmentReady, getBackendByProject, projectUrl } = await import("@/lib/backend/registry");
      const rec = await getBackendByProject(projectId);
      if (!rec) return null;
      const { signInForVisit, supabaseStorageKey } = await import("@/lib/backend/auth/visit-session");
      const storageKey = supabaseStorageKey(projectUrl(rec.ref));
      // La visita de Len usa el BORRADOR (su Chromium mide en loopback, y eso
      // va al borrador; spec local 2026-10-09).
      const draft = await ensureEnvironmentReady(rec, "draft");
      // Ahí puede crear el usuario de prueba que nombre.
      return { storageKey, result: await signInForVisit(backendProjectFor({ record: rec, pageSub: null }, draft), who, { createIfMissing: true }) };
    },
    async leerMemoriaDelDueno(userId) {
      return getUserMemory(userId);
    },
    async setPersonalLenMd(userId, text) {
      return setPersonalLenMd(userId, text);
    },
    // The person's own assistant's memory. Lazy import: it reads the database, server-only.
    assistantMemory: {
      async read(assistantId) {
        const { assistantById } = await import("@/lib/assistants/store");
        return (await assistantById(assistantId))?.memory ?? null;
      },
      async save(assistantId, text) {
        const { saveAssistantMemory } = await import("@/lib/assistants/store");
        await saveAssistantMemory(assistantId, text);
        return true;
      },
    },
    // What an agent's customers may be told. Lazy import: it reads the database, server-only.
    assistantCustomers: {
      async read(assistantId) {
        const { assistantById } = await import("@/lib/assistants/store");
        return (await assistantById(assistantId))?.customerNote ?? null;
      },
      async save(assistantId, text) {
        const { saveAssistantCustomerNote } = await import("@/lib/assistants/store");
        await saveAssistantCustomerNote(assistantId, text);
        return true;
      },
    },
    // Las notas de /.len/memory. Import perezoso: tiran de la base, server-only.
    memoryNotes: {
      async list(projectId) {
        const { listNotes } = await import("@/lib/agent/memory/store");
        return listNotes(projectId);
      },
      async upsert(projectId, note, authorId) {
        const { upsertNote } = await import("@/lib/agent/memory/store");
        return upsertNote(projectId, note, authorId);
      },
      async remove(projectId, name) {
        const { deleteNote } = await import("@/lib/agent/memory/store");
        return deleteNote(projectId, name);
      },
    },
    // `present`: what Len delivers goes to the PRIVATE store, under the project and the turn, and is
    // served by the project's route to whoever has access (spec local 2026-10-26-len-skills, §4.9).
    // Never the project's folder, never public, never published.
    async storeDeliverable(projectId, turnId, name, bytes, contentType) {
      const { deliveryStore } = await import("@/lib/agent/skills/deliveries");
      const { deliverableLocation } = await import("@/lib/agent/skills/present");
      const { randomBytes } = await import("node:crypto");
      const store = deliveryStore();
      if (!store) throw new Error("This server has no private store for delivered files.");
      const where = deliverableLocation(projectId, turnId, name, randomBytes(4).toString("hex"));
      await store.put(where.key, bytes, contentType);
      return { url: where.url };
    },
    async indexDeliveries(projectId, turnId, files) {
      const { indexDeliveries } = await import("@/lib/agent/skills/delivery-index");
      await indexDeliveries(projectId, turnId, files);
    },
    // `Read` of an image made in the box (spec local 2026-10-27-len-pdf-skill, §4.7). Lazy import: the
    // native image binding.
    async imageForModel(bytes, opts) {
      const { imageForModel } = await import("@/lib/agent/image-for-model");
      return imageForModel(bytes, opts);
    },
    // The skills of /.len/skills and ~/.len/skills. Lazy import, like the notes: the database.
    skillStore: {
      async list(scope, ownerId) {
        const { listSkills } = await import("@/lib/agent/skills/store");
        return listSkills(scope, ownerId);
      },
      async upsert(scope, ownerId, name, text, authorId) {
        const { upsertSkill } = await import("@/lib/agent/skills/store");
        return upsertSkill(scope, ownerId, name, text, authorId);
      },
      async remove(scope, ownerId, name) {
        const { deleteSkill } = await import("@/lib/agent/skills/store");
        return deleteSkill(scope, ownerId, name);
      },
    },
    // The subagent types of /.len/agents and ~/.len/agents, the same way.
    agentStore: {
      async list(scope, ownerId) {
        const { listAgents } = await import("@/lib/agent/subagents/agent-store");
        return listAgents(scope, ownerId);
      },
      async upsert(scope, ownerId, name, text, authorId) {
        const { upsertAgent } = await import("@/lib/agent/subagents/agent-store");
        return upsertAgent(scope, ownerId, name, text, authorId);
      },
      async remove(scope, ownerId, name) {
        const { deleteAgent } = await import("@/lib/agent/subagents/agent-store");
        return deleteAgent(scope, ownerId, name);
      },
    },
    // LEN'S MCP CONNECTORS (spec local 2026-11-06-conectores-mcp, §5.1): ~/.len/mcp.json, readable even with them off.
    mcpConfigStore: {
      async read(personId) {
        const { readMcpConfig } = await import("@/lib/mcp-connectors/store");
        return (await readMcpConfig(personId)).text;
      },
      async save(personId, text) {
        const [{ saveLenMcpConfig }, { realLenFileDeps }] = await Promise.all([import("@/lib/mcp-connectors/len-file"), import("@/lib/mcp-connectors/real")]);
        return saveLenMcpConfig(personId, text, realLenFileDeps());
      },
    },
    // Len sabe de tus resultados. Import perezoso: las consultas tiran de la
    // base y del chat, server-only.
    resultados: {
      async visitas(projectId, zona, rango) {
        const { resumirVisitas } = await import("@/lib/resultados/visitas");
        return resumirVisitas(projectId, zona, rango);
      },
      async formularios(projectId, userId, zona, filtro) {
        const { resumirFormularios } = await import("@/lib/resultados/formularios");
        return resumirFormularios(projectId, userId, zona, filtro);
      },
      async formulario(projectId, zona, id, opciones) {
        const { abrirFormulario } = await import("@/lib/resultados/formularios");
        return abrirFormulario(projectId, zona, id, opciones);
      },
      async mensajes(projectId, zona, filtro) {
        const { resumirMensajes } = await import("@/lib/resultados/mensajes");
        return resumirMensajes(projectId, zona, filtro);
      },
      async conversacion(projectId, zona, id) {
        const { leerConversacion } = await import("@/lib/resultados/mensajes");
        return leerConversacion(projectId, zona, id);
      },
      // Phase 4E: the person's own assistant's conversations with the visitors, read only in HER session.
      async herConversations(assistantId, zone, filter) {
        const { herConversations } = await import("@/lib/assistants/visitor/inbox");
        return herConversations(assistantId, zone, filter);
      },
      async herConversation(assistantId, zone, id) {
        const { herConversation } = await import("@/lib/assistants/visitor/inbox");
        return herConversation(assistantId, zone, id);
      },
      async answersOn(projectIds) {
        const [{ assistantOnPage }, { answersVisitors }] = await Promise.all([import("@/lib/assistants/visitor/store"), import("@/lib/assistants/visitor/on-page")]);
        const found = await Promise.all(projectIds.map((id) => assistantOnPage(id).catch(() => null)));
        return found.some((f) => answersVisitors(f));
      },
    },
    async loadProject(projectId, userId) {
      const rows = await db
        .select({
          data: schema.projects.data,
          title: schema.projects.title,
          subdomain: schema.projects.subdomain,
          publishedAt: schema.projects.publishedAt,
          userBrief: schema.projects.userBrief,
          brief: schema.projects.brief,
        })
        .from(schema.projects)
        .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId)))
        .limit(1);
      return rows[0] ?? null;
    },
    // I4 — la escritura pasa por `actualizarData`: lee, aplica y escribe SÓLO
    // si la fila no se ha movido, reintentando encima de quien se colara. Antes
    // esto era un `UPDATE … SET data = <blob>` con el blob que `persistPage`
    // había construido sobre una lectura anterior: un turno del Agente dura
    // minutos, y todo lo que el dueño guardara mientras tanto —sus ajustes, su
    // otra subpágina— volvía atrás sin que nadie fallara.
    //
    // LANZA si no pudo: un guardado que falla en silencio es la avería misma.
    async saveProjectData(projectId, userId, aplicar) {
      const r = await actualizarData({ projectId, userId, aplicar });
      if (!r.ok) {
        throw new Error(r.motivo === "conflicto" ? CONFLICTO_AL_GUARDAR : "project not found");
      }
      // EL TÍTULO DEL PROYECTO EN BLANCO (plans/crear-es-len): en cuanto la
      // portada tiene `<title>`, el de relleno se va. Sin `await`: no retrasa
      // el turno, y la función no lanza.
      void adoptPlaceholderTitle(projectId, userId, r.data.html ?? "");
    },
    async snapshotVersion(args) {
      // Best-effort, same as the ai-design route: a snapshot failure must
      // never break the tool call that produced real, saved output.
      //
      // EL ID SE DEVUELVE, no se tira. Es la dirección a la que vuelve el
      // Deshacer del Chat; el `.catch` lo convertía en `undefined` y dejaba al
      // botón sin más camino que mandar el documento, que se sanea y perdía el
      // JavaScript del modelo. Un fallo aquí sigue sin costar el turno: sale
      // `null` y ese turno simplemente no ofrece Deshacer.
      return await createVersion({
        projectId: args.projectId,
        html: args.html,
        label: args.label,
        source: args.source as VersionSource,
        page: args.page,
        isBaseline: args.isBaseline,
      }).catch((err: unknown) => {
        // eslint-disable-next-line no-console
        console.error("[agent] snapshot failed", err);
        return null;
      });
    },
    async provisionOwnerChat(projectId, userId, opts) {
      try {
        // Thread the email through so an agent-created owner chat_user carries
        // it — getOrCreateOwnerChatUser short-circuits on an existing row, so a
        // null here would strand the owner without an email forever.
        await getOrCreateOwnerChatUser(projectId, userId, {
          email: opts.email,
          displayName: opts.displayName,
        });
      } catch (err) {
        console.warn("[agent] owner chat provisioning failed (will retry lazily)", err);
      }
    },
    async cambiosSinPublicar(projectId, userId) {
      try {
        return await leerCambiosSinPublicar(projectId, userId);
      } catch (err) {
        // El ajuste YA se guardó; lo que falló es saber si la página publicada
        // lo refleja. Ante la duda, «todavía no»: decir «cuando publiques» de
        // más es el fallo seguro (el mismo que acepta la franja), decir «ya lo
        // ven» de más es la mentira que esto vino a quitar.
        console.warn("[agent] no se pudo leer la deriva de publicación", err);
        return true;
      }
    },
    async listAudioAssets(projectId) {
      const assets = await getAssetStorage().listAudio(projectId);
      return assets.map((a) => ({ url: a.url, name: a.filename }));
    },
    async fetchImageManifest() {
      return readImageManifest();
    },
    async fetchImage(url) {
      // Same SSRF guard as GET /api/projects/[id]/proxy-image: validateUrl
      // blocks loopback/RFC-1918/link-local + non-http(s) schemes, and a manual
      // redirect is refused (following one would bypass the validated host).
      const valid = await validateUrl(url);
      if (!valid.ok) return { ok: false, error: "url_blocked" };
      let res: Response;
      try {
        res = await fetch(valid.value.url, {
          redirect: "manual",
          headers: { accept: "image/*" },
        });
      } catch {
        return { ok: false, error: "fetch_failed" };
      }
      if (!res.ok) return { ok: false, error: "upstream_error" };
      const mime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!IMAGE_EDIT_ALLOWED_MIME.has(mime)) return { ok: false, error: "unsupported_type" };
      const declared = Number(res.headers.get("content-length") || 0);
      if (declared && declared > FETCH_IMAGE_MAX_BYTES) return { ok: false, error: "too_large" };
      const buf = await res.arrayBuffer();
      if (buf.byteLength > FETCH_IMAGE_MAX_BYTES) return { ok: false, error: "too_large" };
      return { ok: true, base64: Buffer.from(buf).toString("base64"), mimeType: mime };
    },
    async uploadAsset(projectId, bytes, mime, _name) {
      // Same storage core as POST /api/projects/[id]/assets — hash-named, so
      // the filename is derived from the bytes (the display name is unused).
      const ext = extForMime(mime) ?? "png";
      const meta = await getAssetStorage().put(projectId, bytes, ext, mime);
      return { url: meta.url };
    },
    async editImage(userId, input) {
      return editImage(input, {
        callProvider: realImageEditTransport(),
        debit: async (cost) => {
          await debit(userId, cost, { provider: "openai", model: OPENAI_IMAGE_EDIT_MODEL_ID, images: 1 });
        },
      });
    },
    async setUserBrief(projectId, userId, value) {
      return setProjectUserBrief(projectId, userId, value);
    },
    async renombrarProyecto(projectId, userId, title) {
      return renameProject(projectId, userId, title);
    },
    // Los mismos dos que usa el panel de Versiones. `listVersions` ya devuelve
    // del más nuevo al más viejo y comprueba la propiedad; `restoreVersion`
    // también, y devuelve null cuando la versión no es de este dueño.
    async listVersions(projectId, userId, page) {
      const { listVersions } = await import("@/lib/projects/versions");
      // 🔴 SE FILTRA AQUÍ. `listVersions` devuelve TODOS los ámbitos de página
      // —el panel de Versiones filtra en el cliente— así que sin este filtro
      // «deshaz» estando en /menu podía restaurar un snapshot de la Home sobre
      // la subpágina. El propio módulo lo dice en su cabecera: los snapshots
      // están separados por página justamente para que eso no pase.
      const todas = await listVersions({ projectId, userId });
      return todas
        .filter((v) => v.page === page)
        .map((v) => ({ id: v.id, label: v.label, source: v.source }));
    },
    async deshacerTurnoAnterior(projectId, userId, chatRowId) {
      const { deshacerTurno, ultimoTurnoDeshacible } = await import("@/lib/projects/deshacer-turno");
      const turnId = await ultimoTurnoDeshacible(projectId, chatRowId);
      if (!turnId) return { ok: false, motivo: "sin_turno" } as const;
      return deshacerTurno({ projectId, userId, turnId, ...(chatRowId ? { recordAs: chatRowId } : {}) });
    },
    async versionHtml(projectId, userId, versionId) {
      const { getVersionHtml } = await import("@/lib/projects/versions");
      return getVersionHtml({ projectId, userId, versionId });
    },
    async restoreVersion(projectId, userId, versionId, escritura) {
      const { restoreVersion } = await import("@/lib/projects/versions");
      return restoreVersion({ projectId, userId, versionId, ...(escritura ? { escritura } : {}) });
    },
  };
}

export interface AgentSession {
  /** The forked skill this child is already executing; it cannot launch itself. */
  runningSkill?: string;
  /** «Crear» cards (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): the skills a `skill` call answered in
   *  THIS turn (DeepSeek's `turnLoads`, «already loaded» included) — `propose_action` needs its skill loaded here. */
  turnSkillLoads?: Set<string>;
  /** A subagent's session: it never proposes a card (DeepSeek: «Cards are offered in the main conversation only»). */
  isSubagent?: true;
  /** This turn's chat row: the answer a card follows. */
  chatRowId?: string;
  /** This turn's chat (an `agentChats` id, spec local 2026-11-28-varios-chats-como-claude-code): what a scheduled task,
   *  an event task or a message to/from an agent records as the chat it was born in. */
  conversationId?: string;
  /** A card was accepted this turn (DeepSeek: one card per turn, the first wins). */
  cardProposedThisTurn?: boolean;
  projectId: string;
  userId: string;
  /**
   * QUIÉN HABLA, si no es el dueño (un miembro del proyecto, lib/projects/acceso.ts).
   * `userId` sigue siendo el DUEÑO —con él se lee y escribe el proyecto y él paga—;
   * lo PERSONAL (su memoria) es de quien habla. Ausente = el dueño.
   */
  personId?: string;
  /**
   * QUIÉN ESCRIBE. Ausente = Len. `"usuario"` = la terminal del usuario (la #17
   * de plans/len-agente-2026/notas/fase-5-taller.md): pasa por la misma puerta
   * que Len —también con JavaScript, desde el 2026-10-07— y su versión se
   * etiqueta como suya, no como «Before AI edit».
   */
  autor?: "usuario";
  /** Con `autor: "usuario"`, DESDE DÓNDE: su terminal (ausente), el editor de
   *  la lente «Código» (la #18) o un agente de fuera por el servidor MCP
   *  (plans/mcp-de-openlen). Cambia cómo se llama su versión y, con `"mcp"`,
   *  que no toque las skills de la persona (no es ella: mayWritePersonalSkills). */
  desde?: "editor" | "mcp";
  /** El modo del turno (`lib/agent/dynamis.ts`). Ausente = Len. */
  mode?: AgentMode;
  /** UNA APP WEB (F3 de la spec local 2026-10-07-apps): `project.data.app` al
   *  empezar el turno. Ausente o `null` = una página. Lo leen el manual que
   *  devuelve Read, las guardas de la escritura y las herramientas que en una
   *  app hacen otra cosa (deshacer, publicar). */
  app?: AppDeProyecto | null;
  /** CARRIL 3 (Bloque 2, spec local 2026-12-11): `project.data.build` al empezar
   *  o activar durante el turno. Mutuamente excluyente con `app`. */
  build?: BuildOfProject | null;
  /** A TOOL (spec local 2026-11-04-herramientas-hechas-por-len, §4.8): `publish` installs, and the eyes can open
   *  the installed version. Absent = not a tool. */
  tool?: boolean;
  /** A GAME (spec local 2026-11-05-modo-juego-design, §8.4): the game posture and the `game-development` skill.
   *  Absent = not a game. */
  game?: boolean;
  /** A THEME project (spec local 2026-11-27-temas-del-workspace, §4.5): `publish` installs it for the speaker instead of
   *  publishing a site. Absent = not a theme. */
  theme?: boolean;
  /** Len in the person's SPACE (spec local 2026-11-19-agentes-para-todos, §6.3): `create_assistant` hands a card that
   *  makes an agent living there, with no page. Absent elsewhere and in an agent's own turn. */
  space?: true;
  /** The project OWNER is on a paid plan. Read once per turn by the route. Every plan gets the box (18/12/2026);
   *  absent or false, the box also fits the Free plan's own daily cap (lib/agent/sandbox/choose.ts). */
  ownerPaid?: boolean;
  /** Who pays the box, when it isn't the owner's credits: a turn of the free Len (lib/agent/free-len/). */
  chargeBox?: typeof import("@/lib/agent/sandbox/billing").chargeSandbox;
  // ⚰️ Aquí vivían `taggedHtml` (el documento activo con ids, contra el que se
  // aplicaban las ops) y `baseHtml` (contra qué comparar si otro escribió). Len
  // 2.0 edita ficheros (plans/len-2/ficheros-plan.md): cada herramienta lee la
  // fila, y «cambió desde que lo leíste» se decide contra `leidos`.
  /**
   * LO QUE EL USUARIO ESCRIBIÓ EN ESTE TURNO.
   *
   * La sesión no lo llevaba, y eso hacía estructuralmente imposible cualquier
   * guarda de PROCEDENCIA: ninguna herramienta podía contrastar lo que el modelo
   * pide con lo que el usuario dijo. Hoy lo usa la guarda de enlaces
   * inventados; es también la pieza que faltaba para las demás de esa familia.
   * Ausente ⇒ las guardas que dependen de él no opinan.
   */
  userPrompt?: string;
  /** F4 Task 1 — the slug of the page this turn is active on (route-validated
   *  against data.pages), or null for the home document (data.html). Threaded
   *  from the route's own validation, cloned from ai-design's page handling.
   *  Read-only in T1 — T2 makes tool writes respect it (the W1 pin). */
  page: string | null;
  /** Autoridad del turno para crear o borrar la cápsula. Se recalcula sólo
   * por página al mover el foco; un turno OFF nunca puede encenderse. */
  /** El brief del proyecto. Va en la sesión porque lo necesita
   *  `persistHtmlChange`, y enhebrarlo por los 6 llamadores sería ruido. Sin
   *  `brief`, `preparePage` se salta la etapa de imágenes y el modelo entrega
   *  cajas grises que nadie rellena. */
  brief?: string | null;
  /** Session email (session.user.email), threaded from the route so an
   *  agent-provisioned owner chat_user is created WITH an email — mirrors
   *  what the settings route passes to getOrCreateOwnerChatUser. */
  ownerEmail: string | null;
  /** Successful edit_image calls so far this request. The route inits it to
   *  0; the tool caps it at 1 per turn (each edit is a paid Gemini image op). */
  imageEditsThisTurn: number;
  /** Guardados SEGUIDOS que chocaron con `CONFLICTO_AL_GUARDAR` este turno;
   *  uno bueno la pone a cero. Opcional: ausente es 0.
   *  Ver `CONFLICTO_REPETIDO`. */
  conflictosAlGuardar?: number;
  // ⚰️ `behaviorJs` (la promesa de `prueba_js`) y `rechazoPrueba` se fueron con
  // `editar_runtime` en Len 2.0: ninguna herramienta los escribía ya.
  // ⚰️ `entroACiegas` e `idsVistos` eran del plano B (sólo el índice en el
  // contexto): se fueron con él (T8c).
  /** find_photo calls so far this request. Read-only + exempt from the action
   *  budget, but the curated catalog is finite: after the 2nd empty result the
   *  tool tells the model to pivot instead of retrying variants, and a hard
   *  per-turn ceiling refuses further searches — so a hunt for a genre the
   *  catalog lacks (e.g. terror/gore) can't loop until the turn cap. Route
   *  inits it to 0. */
  photoSearchesThisTurn: number;
  // ⚰️ AQUÍ VIVÍA `pidioSubdominioEsteTurno`: el flag que marcaba «ya le dije
  // este turno que preguntara» para cazar una SEGUNDA llamada a `publicar`.
  //
  // Se va el 2026-09-01 con `preguntar`. Era la mitad vigilante de un parche
  // cuya otra mitad era una orden en prosa («NO vuelvas a llamar…»), y su
  // propio comentario ya reconocía que «no se armaba jamás» en el caso que de
  // verdad pasa —el modelo manda UNA sola llamada con el nombre inventado, así
  // que nunca llegaba a leer la negativa que lo armaba—.
  //
  // Lo que SÍ para ese caso es la comprobación de `mensajeDelUsuario`, que
  // sigue en pie y no depende del turno: un nombre que el dueño no escribió se
  // rechaza en la primera llamada y en la quinta.
  /** Lo que el usuario escribió ESTE turno, tal cual. Sólo lo lee `publish`,
   *  para distinguir un subdominio que dio el DUEÑO de uno que el modelo se
   *  inventó — ver su comentario. Opcional: sin él la comprobación no se aplica,
   *  así que un llamador que no lo pase no bloquea nada por sorpresa. */
  mensajeDelUsuario?: string;
  /** Lo que el dueño CONTESTÓ este turno en una tarjeta de pregunta (lo elegido
   *  y lo escrito, una entrada por cada cosa): `ask_user_question` espera dentro
   *  del turno desde Len 2.5, así que su respuesta no llega como mensaje. Lo lee
   *  `publish` junto a `mensajeDelUsuario`: una dirección que el dueño dio ahí es
   *  suya, no inventada. */
  answeredThisTurn?: string[];
  /** What the owner wrote in this conversation before this turn (`ownerWordsOfConversation`). `publish` asks for it
   *  only when the address isn't in this turn's words. Absent = only this turn counts. */
  earlierOwnerWords?: () => Promise<readonly string[]>;
  /** The project's instructions (`/LEN.md`) as this turn found them. */
  userBrief?: string | null;
  /**
   * EL IDIOMA DE LA INTERFAZ del dueño (`idioma` del panel). Lo usa la revisión
   * de seguridad de `publish` para escribir sus hallazgos en ese idioma.
   * Ausente = inglés.
   */
  uiLocale?: string;
  /** Búsquedas de foto SEGUIDAS que no devolvieron nada. Se reinicia con la
   *  primera que sí encuentra: lo que delata un callejón sin salida son las
   *  vacías CONSECUTIVAS, no el total. */
  busquedasVaciasSeguidas: number;
  /** Capturas de `view_page` en este turno (los ojos como Claude Code, 14/10):
   *  gratis, pero cada una son ~1.000 tokens en las vueltas siguientes. */
  screenshotsThisTurn?: number;
  /** The files the user attached in this conversation (a PDF), by the path Len
   *  reads them at (`lib/agent/attachments.ts`). Set by the route. */
  attachments?: ReadonlyMap<string, AttachedFile>;
  /** El /node_modules de la terminal de una app, al día tras `npm install`
   *  aunque el comando no haya acabado (`herramientas-de-app.ts`). */
  nodeModulesView?: NodeModulesView;
  /** LA PESTAÑA DEL TURNO (14/10): `use_page` y la captura de `view_page` siguen
   *  donde la dejó la anterior, como la sesión de navegador de Claude Code. Se
   *  cierra al acabar el turno (`closeBrowserTab`, en la ruta). */
  browserTab?: BrowserTabHolder;
  /** LAS CAPTURAS DEL TURNO (27/10): cada una de `view_page` y `use_page`, por la ruta que la
   *  herramienta le dio (`keepScreenshots`), para que `present` la entregue. Empieza vacía. */
  screenshots?: Map<string, Uint8Array>;
  /** Cuántas se han guardado en el turno: el número de la siguiente ruta, aunque se suelten viejas. */
  screenshotsKept?: number;
  /** Miradas `medir` de este turno — Chromium, sin modelo. Tienen tope igual,
   *  pero más alto: lo que acota es el tiempo de render, no el dinero. */
  miradasMedirEsteTurno?: number;
  /** F2 · consultas de `web_search` y páginas de `web_fetch` de este turno:
   *  sus topes (`lib/agent/web/herramientas.ts`) son para que «investiga esto»
   *  no se convierta en un rastreador. */
  consultasWebEsteTurno?: number;
  /** `image_search`s done in this turn (cap `IMAGE_SEARCHES_PER_TURN`). */
  imageSearchesThisTurn?: number;
  /** `search_places` calls done in this turn (cap `PLACES_SEARCHES_PER_TURN`). */
  placesSearchesThisTurn?: number;
  /** Optional browser-shared coordinates for this turn only (never stored in DB). */
  userLocation?: UserLocation | null;
  paginasWebEsteTurno?: number;
  /** LEN 2.0 · lo leído en este turno, por ruta, como lo apunta Claude
   *  Code. Sin leer no se edita, y «cambió desde que lo leíste» se decide
   *  contra esto. Empieza vacío en cada turno (plans/len-2/ficheros-plan.md, B3). */
  leidos?: Leidos;
  /** Plan Ruta 98 % (P2): just-in-time path rule ids already injected this turn (at most once each). */
  appliedPathRules?: Set<string>;
  /** LEN 2.0 · las rutas escritas este turno, la más reciente primero: el
   *  «orden por fecha» de Grep y Glob (decisión B6). */
  escritos?: string[];
  /** Pieza 4 de Len 2.5: el tope de visitas de `use_page` a la vez de ESTE
   *  turno (`MAX_CONCURRENT_VISITS`). Se crea con la primera visita. */
  visitLimit?: <T>(fn: () => Promise<T>) => Promise<T>;
  /** Cómo estaba cada fichero antes de su PRIMERA escritura de este turno. Lo
   *  que la página ya decía sigue siendo de la página aunque un Edit anterior
   *  del mismo turno lo quitara: los avisos de procedencia lo cuentan como
   *  fuente (E del 26/09, oficina-y-whatsapp). */
  alEmpezar?: Map<string, string>;
  /** Todo el sitio como estaba al empezar el turno —cada página y su
   *  memoria—, en un solo texto. Es fuente para los avisos de procedencia:
   *  un precio o un enlace que ya estaba en OTRA página no lo inventó Len al
   *  copiarlo (H13). Se toma en la primera escritura del turno. */
  sitioAlEmpezar?: string;
  /** UNA APP (F3): su carpeta como estaba antes de la primera escritura del
   *  turno. Contra ella se decide qué NO compila por culpa de este turno
   *  (`lib/agent/compila-la-app.ts`), y con ella se mide la línea base. */
  carpetaAlEmpezar?: Map<string, string>;
  /** UNA APP (plan 03): tipos y lint pendientes y entregados, como el registro
   *  del LSP de Claude Code (`lib/agent/types-and-lint.ts`). */
  typesAndLint?: TypesAndLintState;
  /** F1 · la terminal de este turno (`lib/agent/terminal/`), si Len la usó, y
   *  cómo estaban sus ficheros tras el último comando: contra eso se decide
   *  qué cambió en el siguiente. Se cierra al acabar el turno. */
  terminal?: TerminalBackend;
  fotoDeLaTerminal?: Record<string, string>;
  /** LEN MINI: `terminal` is the interpreted one while no command has needed the box yet
   *  (`lib/agent/terminal/deferred-box.ts`). */
  boxDeferred?: true;
  /** LA TERMINAL REAL (spec local 2026-10-21-real-terminal-e2b): el turno, para la
   *  caja del proyecto (quién la tiene) y su fila en el libro. */
  turnId?: string;
  /** SKILLS (spec local 2026-10-26-len-skills): OpenLen's, the project's and the speaker's, resolved
   *  for this turn (`lib/agent/skills/registry.ts`). Absent = none. */
  skills?: SkillSet;
  /** The skills already in this conversation (loaded with `skill` or invoked with /name): `skill`
   *  answers Claude Code's «already loaded» line instead of sending them again. */
  loadedSkills?: Set<string>;
  /** The copy of each of them the model has (`skillDigest` of the text it was given), as Claude Code compares
   *  them: a skill whose text changed goes again, behind its re-invocation line. A name with none: unchanged. */
  loadedSkillDigests?: Map<string, string>;
  /** A read-only subagent (spec local 2026-11-01-subagentes-de-len, §4.2) or the person's own assistant: Write, Edit
   *  and what a command changes in the project are refused (`READ_ONLY_REFUSAL`). Absent for Len. */
  readOnly?: true;
  /** An agent's turn follows what its person changes in its tools (lib/len-artifacts/changes.ts): a tool it publishes in
   *  the turn is added here, so it is followed from then on. Absent when nothing is followed (Len, a server turn). */
  artifactWatch?: { add(tool: { readonly id: string; readonly slug: string; readonly title: string }): void };
  /** THE PERSON'S OWN ASSISTANT (spec local 2026-11-06-asistente-propio): this turn runs as it. Absent for Len. */
  assistant?: {
    readonly id: string;
    readonly name: string;
    /** Its address name, the one in /<locale>/assistant/<slug>: also the folder of its artifacts, /.artifacts/<slug>/ (spec
     *  local 2026-11-22-artifacts-de-len, §3). Absent when a turn doesn't say. */
    readonly slug?: string;
    /** The projects she serves, her home first (phase 4): `ask_len` passes a request to one of them. */
    readonly projects?: readonly { readonly id: string; readonly title: string }[];
    /** The projects it STARTED with `ask_len`'s `new_project` (spec local 2026-11-21-agente-sigue-su-proyecto), oldest
     *  first, as ~/.assistant/STARTED.md lists them: `ask_len` takes their ids too. Not served: none of their files. */
    readonly started?: readonly { readonly id: string; readonly title: string }[];
    /** The project on her owner's phone (spec local 2026-11-16-movil-es-tu-asistente, §5.3): `ask_len`'s default when
     *  she serves it. Absent outside the phone. */
    readonly viewing?: import("@/lib/assistants/viewing").ViewingProject;
    /** Its home is the person's space (spec local 2026-11-19-agentes-para-todos, §6.4): it may write the space's files.
     *  Absent or false for an assistant whose home is its page. */
    readonly inSpace?: boolean;
    /** It follows an agent file (spec local 2026-11-19-agentes-para-todos, §6.7): its visitors hear
     *  `~/.assistant/CUSTOMERS.md`, never its memory, and that file is its to write. */
    readonly withAgentFile?: boolean;
    /** A message from Len woke this turn (spec local 2026-11-21-len-y-el-agente-conversan, decision 8): no person spoke in
     *  it, so `message_len` carries no owner words, and it can't `ask_len`, schedule or connect anything
     *  (lib/assistants/messages/woken.ts). Set by the route for a `len-message` turn; absent in a person's turn. */
    readonly woken?: true;
    /** The server started this turn — its scheduled task, or Len's message (`woken` too): nobody typed it, so
     *  `message_len` passes no owner words (a scheduled run's `mensajeDelUsuario` is the task's prompt). Absent in a
     *  turn the person typed. */
    readonly serverStarted?: true;
  };
  /** LEN's turn an agent's message woke, when none of the messages it claimed carries the owner's words (spec local
   *  2026-11-21-len-y-el-agente-conversan, decision 8; final review I2): it runs as the owner with no owner in it, so
   *  scheduling and anything connected are refused (lib/assistants/messages/woken.ts). The page stays his to edit: the
   *  framing guards it. Set by the route; absent in every other turn. */
  wokenByAgent?: true;
  /** Paso 2b (spec local 2026-12-09-paso-2b-chats-entre-sesiones): a turn woken by a peer chat message with no owner
   *  words — refuses publish, scheduling, and connected MCP tools (`PEER_WOKEN_REFUSAL`). */
  wokenByPeer?: true;
  /** Paso 2b: cross-session chat context for `list_chats` and `message_chat` (scoped strictly to `userId`). */
  peerChats?: {
    readonly userId: string;
    readonly chatId: string;
    readonly ownerWords?: string | null;
    incomingHopChain?: readonly string[];
    readonly locale?: string | null;
  };
  /** Child chats (`start_chat`, spec local 2026-12-24-chats-hijos): absent where Len can't open any. */
  childChats?: {
    /** The account has Len Spark. */
    readonly spark: boolean;
    /** Cards shown in this turn. */
    proposed: number;
    planning?(): boolean;
  };
  /** LEN'S side of the messages (`message_agent`; spec local 2026-11-21-len-y-el-agente-conversan, §1): the agents of
   *  the person (the project's owner, whoever speaks) related to THIS project — the one that asked for the turn, one
   *  that serves it, one that started it — with the home each one's turn runs in. Absent for an agent, and when none
   *  is related. */
  relatedAgents?: readonly { readonly id: string; readonly name: string; readonly homeProjectId: string }[];
  /** What the visuals of this conversation shared with the person's message (spec local 2026-11-22-visuales-de-verdad,
   *  §2): read when `read_widget_context` runs, since a correction or an answer can replace them while the turn runs. */
  visualStates?: () => readonly HeldVisualState[];
  /** Her turn: the photos and files of the owner's message, for the Len turn her `ask_len` starts (spec local
   *  2026-11-16-movil-es-tu-asistente, §5.4.7). Absent for Len, and when the message had none. */
  ownerAttachments?: {
    readonly images: readonly import("@/lib/projects/chat-photos").ChatPhoto[];
    readonly files: readonly import("@/lib/projects/chat-files").AttachedFile[];
  };
  /** Who holds the project's box in this session when it is not the turn: a subagent's run id (spec local
   *  2026-11-01-subagentes-de-len, §4.8). Its `turnId` stays the launching turn's, for undo. */
  terminalHolderId?: string;
  /** An isolated subagent (spec local 2026-11-02-subagentes-de-len-fase-4, §4): `projectId` is its copy, and this is
   *  the real project, whose LEN.md, memory, skills and agents it reads and writes. Absent otherwise. */
  parentProjectId?: string;
  /** A turn that works on a COPY of the project (a Len Watch turn in its worktree, spec local 2026-10-31-len-watch):
   *  what belongs to the project itself, like an artifact's row (spec local 2026-11-22-artifacts-de-len, §1), is refused. */
  inProjectCopy?: true;
  /** Nobody started this turn (`lib/agent/unattended.ts`: a goal round, or one the server started — a scheduled task, Len Watch,
   *  «Hazlo», a message — except `ask_len` with the owner's typed words): set by the route. What only
   *  changes how OpenLen looks to a person (`set_theme`, ruling R24) is refused. Absent in a turn a person started. */
  unattended?: true;
  /** Una línea que va delante de la salida del siguiente comando: la terminal de
   *  este turno es la limitada (o la caja se paró). Se dice una vez. */
  sandboxNotice?: string;
  /** Cuántas salidas largas de la terminal se guardaron en /tmp/tool-results. */
  salidasGuardadas?: number;
  /** La zona del usuario (IANA). La manda el panel con cada turno; sin ella,
   *  la guardada; sin ninguna, `ZONA_SIN_DATO`. Las herramientas de resultados
   *  cuentan «hoy» en esta zona (plans/len-resultados/diseno.md §7). */
  zonaHoraria?: string;
}

export interface ToolOutcome {
  /** functionResponse.response que vuelve al modelo. Siempre presente. */
  response: Record<string, unknown>;
  /** A «Crear» card `propose_action` accepted: the chat draws it under this answer (spec local
   *  2026-11-04-herramientas-hechas-por-len, §4.10). */
  toolCard?: import("@/lib/tools/cards/types").ToolCardView;
  /** The card of a chat Len proposed or opened (`start_chat`), drawn under the answer. */
  chatProposal?: import("@/lib/agent-chats/children/types").ChatProposalView;
  /** A server Len added or changed in ~/.len/mcp.json waits for the person (spec local 2026-11-06-conectores-mcp, §5.3):
   *  the chat draws OpenLen's «Conectar» card under this answer. The response is the save's own. */
  mcpApproval?: import("@/lib/mcp-connectors/approval").McpApprovalCard;
  /** Ends the run after this step, with no further model call (a child's `structured_output`, DeepSeek's
   *  activation output). */
  final?: true;
  /** Los ojos como Claude Code (14/10): capturas que vuelven al modelo como
   *  IMÁGENES —él las mira, sin nadie que se las describa—. El bucle las pone
   *  en el mensaje que sigue a los resultados de la tanda. */
  images?: readonly InlineImage[];
  /** `use_page record: true` (spec local 2026-12-16-grabacion-de-la-visita): the visit as a GIF with the clicks marked,
   *  like Claude in Chrome's `gif_creator`. For the OWNER: the loop stores it for the step's card in the chat and
   *  never puts it in what the model sees. */
  recording?: InlineImage;
  /** Pieza 8 · el `deferContext` de DeepSeek: un texto que el modelo lee en su
   *  paso siguiente, detrás de los resultados de la tanda (el cierre de un
   *  encargo). Lo añade el bucle al mensaje que lleva las respuestas. */
  notice?: string;
  /** LA LISTA DE PROGRESO (spec local 2026-10-15): la lista entera que acaba
   *  de escribir `todo_write`. El bucle la lleva en el evento `action` y de ahí
   *  a la tarjeta guardada, su única copia; el modelo lee la línea de `response`. */
  todos?: readonly TodoItem[];
  /** LOS VISUALES DE LEN (spec local 2026-10-16-len-inline-visuals): el visual
   *  que acaba de dibujar `show_widget`. Mismo camino que `todos`: el bucle lo
   *  lleva en el evento `action` y la tarjeta guardada es su única copia; el
   *  modelo lee la línea de `response` y su propia llamada en el historial. */
  widget?: VisualWidget;
  /** The files `present` delivered (spec local 2026-10-26-len-skills), for the chat's card. */
  delivered?: readonly DeliveredFile[];
  /** Inline interactive map card produced by `search_places` (spec local 2026-12-02). */
  placesMap?: PlacesMapCardData;
  /** The pages `web_search` or `web_fetch` looked at, for the chat only: the model reads them in `response`. */
  sources?: readonly WebSource[];
  /** The run a `subagent` call started (spec local 2026-11-01-subagentes-de-len): its card finds it again after a reload. */
  subagent?: SubagentRef;
  /** What her `ask_len` passed (spec local 2026-11-16-movil-es-tu-asistente, §5.4): Len's row and project, for her card. */
  lenRequest?: import("@/lib/assistants/len-request-ref").LenRequestRef;
  /** LOTE 7-8 · el dueño DESCARTÓ la pregunta para hablar (el `ASK_CANCELLED`
   *  de DeepSeek). El modelo lee el error de `response`; la tarjeta NO es un
   *  fallo (DeepSeek la pinta `ok`) y el bucle cierra el turno tras la tanda,
   *  como Claude Code cuando el usuario rechaza: el dueño tiene la palabra. */
  dismissed?: true;
  /** H12-a · guardar ya chocó dos veces seguidas en este turno: el bucle no
   *  ejecuta más escrituras y cierra. Lo pone `contarConflictos`. */
  guardarSinSalida?: true;
  /** N41 · POR QUÉ FALLÓ, PARA EL DUEÑO: un código que el chat traduce. Sólo
   *  cuando el fallo es algo que el dueño entiende o puede resolver; sin él, la
   *  tarjeta dice «No pudo». Lo que lee el modelo (`response`) no va a la
   *  tarjeta. Ver `lib/agent/owner-reason.ts`. */
  ownerReason?: OwnerReason;
  /** Tarjeta para el stream (ausente en leer_estado). */
  action?: {
    tool: string;
    ok: boolean;
    summary: string;
    /**
     * ¿LA PÁGINA CAMBIÓ DE VERDAD? El servidor ya lo sabía y sólo se lo decía
     * al MODELO.
     *
     * `persistPage` compara el documento anterior con el nuevo por hash y
     * devuelve `cambio` / `sin_cambio` / `no_se` (`calcularCambio`,
     * lib/page-engine/persist.ts). Ese hecho se metía en la `response` de la
     * herramienta —que va al modelo— junto con la orden literal «NO le digas
     * al usuario que lo arreglaste», y NO salía por el cable. El cliente
     * recibía un evento `html` igualmente (`updatedHtml` se devuelve siempre
     * que `ok`) y pintaba «Aplicado · Deshacer» sobre un turno que no movió
     * un byte. Las dos superficies se contradecían —Versiones no dejaba fila,
     * porque `createVersion` deduplica— y sólo una se ve desde el Chat.
     *
     * Ausente ⇒ el cliente se comporta byte a byte como antes.
     */
    cambio?: "cambio" | "sin_cambio" | "no_se";
    /** Cuántas ediciones se aplicaron de verdad (`applied.appliedCount`). Ya
     *  viajaba a la etiqueta de la versión —«Agente (3 ops): …»— y no a la
     *  tarjeta que el usuario mira. Ausente ⇒ no se dice nada. */
    edits?: number;
    /**
     * QUÉ se cambió, no cuánto. Las ops ya resueltas a algo que sobrevive al
     * turno — ver `lib/agent/ops-descritas.ts` para por qué el `target` crudo
     * no vale (los op-id se estripan y se regeneran).
     *
     * Es la única fuente que SABE en vez de inferir: el diff que pinta el panel
     * compara dos HTML y no ve nada fuera de `<body>`, así que un cambio de CSS,
     * del <title> o del comportamiento le es invisible. Ausente ⇒ el cliente
     * cae a ese diff, como antes.
     */
    ops?: readonly OpDescrita[];
    /** Los valores que la llamada APLICÓ (el hex del acento, la fuente…),
     *  cuando la frase del modelo no los dice. No se pinta: lo lee el historial
     *  para que el modelo no los pierda (H08-b, `lib/agent/valores-de-tema.ts`). */
    valores?: string;
  };
  /** LA CARPETA (pieza 9): los ficheros que tocó la llamada, cada uno con la
   *  versión de su «antes». Es lo que necesita «Deshacer» para devolver el
   *  turno ENTERO (components/workspace-v2/panels/undo-turn.ts); `versionPrevia`
   *  nulo = no se pudo archivar, y entonces el turno no se ofrece deshacer. */
  ficherosTocados?: ReadonlyArray<{ readonly ruta: string; readonly versionPrevia: string | null }>;
  /** HTML nuevo (sin op-ids) para refrescar el iframe. */
  updatedHtml?: string;
  // ⚰️ Aquí viajaba `taggedHtml`, el gemelo con los `data-op-id` del motor, para
  // que los ojos y la medición señalaran nodos. Len 2.0 (T9) señala LÍNEAS: el
  // bucle hace el gemelo con posiciones (`etiquetarConPosiciones`) de
  // `updatedHtml`, en un solo sitio.
  /** LEN 2.0 · cómo estaba el fichero ANTES de esta escritura, tal como lo ve
   *  Read, o `null` si la escritura lo creó. El bucle guarda el primero de cada
   *  página: es la línea base de lo que mida el navegador (T9). Ausente ⇒ no se
   *  sabe, y lo medido en esa página se dice entero. */
  htmlPrevio?: string | null;
  /** LEN 2.0 · lo que esta escritura dejó mal, anclado a una línea de su
   *  fichero (`lib/agent/diagnosticos-de-la-escritura.ts`). El bucle lo junta
   *  con lo medido y lo manda en el `<new-diagnostics>` hermano. */
  diagnosticos?: readonly Diagnostico[];
  /** F4 Task 4 — which slot `updatedHtml` belongs to (session.page at the
   *  moment of the write), null for home. Required whenever `updatedHtml` is
   *  set: `trabajar_en_pagina` can move `session.page` mid-turn, so the html
   *  the loop is about to emit may target a DIFFERENT page than the one the
   *  turn started on — the panel needs this to paint the right canvas slot. */
  page?: string | null;
  /** LA DIRECCIÓN DEL DESHACER: la versión que guarda el documento de ANTES de
   *  esta escritura. Sube al evento `html` y de ahí al botón del Chat, que con
   *  ella pide «servidor, vuelve a esta fila» en vez de mandarle el documento
   *  —que se sanea, y por ahí se le perdía el JavaScript del modelo.
   *
   *  Sólo lo ponen las herramientas que escriben SOBRE un documento anterior.
   *  `crear_pagina` no lo trae: una página que acaba de nacer no tiene «antes»
   *  al que volver, y `restaurar_version` tampoco — ya es un viaje al pasado. */
  versionPrevia?: string | null;
  /** UNA APP (F3): la llamada cambió su código. El cascarón (/index.html) es
   *  el mismo, pero lo que se VE no: es lo que pide comprobar que la app
   *  compila (`diagnosticosDeLaAppTrasEscribir`). NO va en `updatedHtml`: eso
   *  repintaría el lienzo con un documento que no cambió y la terminal leería
   *  el cascarón como el contenido del fichero escrito. */
  appCambiada?: true;
  /** F1 · las OTRAS páginas que escribió la misma llamada (un `sed -i` de la
   *  terminal sobre varias): el bucle hace con cada una lo mismo que con
   *  `updatedHtml`/`page`/`htmlPrevio`/`versionPrevia`. */
  masPaginas?: readonly {
    readonly html: string;
    readonly page: string | null;
    readonly htmlPrevio?: string | null;
    readonly versionPrevia?: string | null;
  }[];
  /** F6a · el comando de la terminal y lo que imprimió, tal cual lo leyó el
   *  modelo: el bucle lo emite como evento `terminal` para la lente
   *  «Terminal» del lienzo. Sólo lo pone `bash`. `cambios`, lo que cambió por
   *  fichero (la #10), sólo para la pantalla. */
  terminal?: {
    readonly command: string;
    readonly salida: string;
    readonly exitCode: number;
    readonly cambios?: CambiosDelComando;
  };
  /** El gate de publicación (publicar). Presente ⇒ el loop emite un evento
   *  `confirm` y le pasa al modelo un estado "esperando_confirmacion". La
   *  herramienta JAMÁS publica: el tap del usuario en la tarjeta es la única
   *  vía que llama al endpoint real (spec §4.4). */
  confirm?:
    | {
        action: "publish";
        subdominio: string;
        idiomas: string[];
        republicar: boolean;
        cambiosDeDatos?: DataChangesPreview;
        secretosQueFaltan?: string[];
        /** La revisión de seguridad (spec local 2026-10-15): lo que Len ya vio. */
        seguridad?: { fingerprint: string; blocking: Finding[]; medium: Finding[] };
        /** Stripe (spec local 2026-10-21-stripe-integration, §6.4): what publishing will copy to live mode. */
        stripe?: StripeForCard;
      }
    | import("./tool-install").ToolInstallConfirm
    // El borrador de respuesta (plans/len-resultados/): la tarjeta sólo manda
    // si el usuario toca.
    | RespuestaPreparada;
  /** La herramienta ESCRIBIÓ en la base. No lo pone cada herramienta a mano:
   *  lo estampa `runAgentTool` contando las llamadas reales a
   *  `saveProjectData`, así que ninguna futura puede olvidarse.
   *
   *  Existe porque un turno que ya mutó de forma durable NO puede terminar
   *  como fallo puro: el bucle lo necesita para que el cliente cierre el turno
   *  «aplicado con aviso» —conservando Undo y transcripción— en vez de pintar
   *  un error rojo sobre una página que sí cambió. `updatedHtml` sólo cubre las
   *  que tocan el documento; los cambios de AJUSTES (hoy, los módulos) son
   *  igual de durables y no emiten html. */
  mutoDurable?: boolean;
  /**
   * CIERRA EL TURNO CON ESTA PREGUNTA. La escribe `preguntar`, y también las
   * herramientas que necesitan un dato que sólo el dueño puede dar.
   *
   * 🔴 POR QUÉ ES UN CAMPO Y NO UNA FRASE EN EL `error`. Hasta hoy, «esto lo
   * decide el usuario» viajaba como `ok:false` con una ORDEN DE COMPORTAMIENTO
   * dentro —«NO vuelvas a llamar a publicar en este turno, termina preguntándole
   * qué dirección quiere»—, y hacía falta además un flag de sesión para cazar al
   * modelo que la desobedecía. Las dos cosas son el mismo parche: pedirle al
   * modelo que se pare, y vigilar si obedeció.
   *
   * Está MEDIDO que no obedece. La primera versión traía un ejemplo y DeepSeek
   * reclamaba «mi-negocio» 3 de 3 veces; se quitó el ejemplo y el eval
   * `publicar-sin-subdominio` demostró que seguía recayendo — ahora inventando
   * el nombre del contexto. El flag por turno suponía dos llamadas y el modelo
   * hacía una sola, así que no se armaba jamás.
   *
   * Con esto la parada la EJECUTA el servidor: en cuanto el modelo llama a
   * `preguntar`, el bucle cierra el turno. No hay orden que obedecer ni flag que
   * vigilar, porque no queda turno en el que reincidir.
   *
   * 🔴 EL TEXTO LO ESCRIBE EL MODELO, y eso no es pereza. Esta frase la LEE el
   * usuario, y el usuario habla uno de diez idiomas. Una pregunta compuesta en
   * el servidor sale en español a un portugués — que es exactamente lo que
   * [[error-del-servidor-como-dato-no-prosa]] prohíbe. El servidor decide
   * CUÁNDO se para; el modelo, que ya escribe en el idioma del usuario, decide
   * QUÉ se dice.
   */
  pregunta?: string;
  /** Pieza 3 de Len 2.5: las preguntas de `ask_user_question`, con sus
   *  opciones, para la tarjeta del chat. Van con `pregunta` (su texto plano). */
  preguntas?: UserQuestion[];
  /** Pieza 3: lo que contestó el dueño dentro del turno, en una línea, para
   *  que la tarjeta se encoja a «Respondiste: …». */
  respuesta?: string;
  /**
   * ¿ESTA EDICIÓN CAMBIÓ EL COMPORTAMIENTO de la página? Es la MISMA decisión
   * con la que se le pide `prueba` al modelo (`cambioConducta`, sin contar el
   * borrado del runtime, que no promete nada). No va al modelo ni a la tarjeta:
   * la lee el arnés, para exigir promesa sólo a los turnos que tocaron
   * comportamiento y no a los que cambiaron un texto.
   */
  cambioConducta?: boolean;
}

// AgentModule name -> the settings key it actually lives under. Identidad en
// todos: la excepción era "pedidos" (settings.orders), y ese módulo se retiró.
// Desde el 2026-08-29 queda Chat y Asistente: las colecciones se fueron con el hub. Since 2026-11-11, only Chat: the
// old page assistant is not Len's to switch (catalog.ts).
const MODULE_SETTINGS_KEY: Record<AgentModule, "chat"> = {
  chat: "chat",
};

/** Los tokens de los que depende que el Tema del editor haga algo. Exportada
 *  desde el 2026-09-04 para que `prompts-superficies.test.ts` pueda atar el
 *  vocabulario que el CONTRATO ordena a esta lista: derivaron en silencio una
 *  vez y el precio fue que toda página nueva naciera sorda al selector de Tema.
 *  (La leía también `cambiar_tema`, retirada con Len 2.0: el selector sigue.)
 *  Desde el 2026-09-29 sólo ata Crear y el Chat: el Tema escribe también en
 *  los nombres propios de la página, y a Len ya no se le ordena `--ol-*`. */
export const TOKENS_DEL_CONTRATO = [
  "--ol-bg",
  "--ol-fg",
  "--ol-accent",
  "--ol-font-display",
  "--ol-r-scale",
] as const;

export function summarizeProjectState(
  row: {
    data: ProjectData;
    title: string;
    subdomain: string | null;
    publishedAt: Date | null;
    /** La deriva entre el borrador y lo que sirve el disco. La calcula el que
     *  llama —`hasUnpublishedChanges` en la ruta, `deps.cambiosSinPublicar` en
     *  `leer_estado`— porque esto es una función pura y la respuesta vive en
     *  la fila. Ausente ⇒ el campo no se pinta. */
    cambiosSinPublicar?: boolean;
    /** El backend del proyecto (plans/pages-backend/design.md): lo que la
     *  página pone en `createClient`. `null`/ausente ⇒ no hay en este servidor. */
    supabase?: { url: string; publishableKey: string } | null;
    /** En una APP, las rutas de su carpeta (`/src/App.jsx`…): el código de una
     *  app no son páginas, y sin la lista Len empezaría cada turno a ciegas,
     *  listando /src. En una página no se pasa: su estado no cambia. */
    ficherosDeLaCarpeta?: readonly string[];
    /** En una APP, las variables del dueño (spec local 2026-10-10): nombre →
     *  entornos. Sin valores: para escribir el código basta el nombre. */
    envVars?: Readonly<Record<string, readonly EnvTarget[]>> | null;
    /** Las Edge Functions (spec local 2026-10-11): por NOMBRE, en el borrador y
     *  en producción, y la URL del borrador para su `curl`. Ausente ⇒ no hay. */
    edgeFunctions?: {
      readonly draft: readonly string[];
      readonly live: readonly string[];
      readonly draftUrl: string;
      readonly secrets: { readonly draft: readonly string[]; readonly live: readonly string[] };
    } | null;
    /** STRIPE (spec local 2026-10-21-stripe-integration, §6.8): the account of each key and the
     *  test-mode webhook endpoints. Absent ⇒ no Stripe yet. */
    stripe?: StripeStateForLen | null;
    /** PROJECT EMAIL (spec local 2026-10-22-email-integration, 6.8): the domain, its status and the month. Absent ⇒ email off. */
    email?: EmailStateForLen | null;
    /** SHOPIFY (spec local 2026-10-22-shopify-storefront, §6.7): the connected store. Absent ⇒ none or Shopify off. */
    shopify?: ShopifyStateForLen | null;
    /** CARRIL 3 (Bloque 2): whether this session has the real E2B sandbox terminal (true) or the limited fallback (false). */
    realTerminal?: boolean;
  },
  /** La página que el dueño tiene abierta en el editor; `null` es la Home. */
  page: string | null = null,
): Record<string, unknown> {
  const app = row.data.app ?? null;
  const build = row.data.build ?? null;
  const modulos = {} as Record<AgentModule, boolean>;
  for (const m of AGENT_MODULES) {
    modulos[m] = row.data.settings?.[MODULE_SETTINGS_KEY[m]]?.enabled === true;
  }
  // ⚰️ AQUÍ SE LEÍA UNA SEGUNDA HOJA: la de la COLECCIÓN
  // (`settings.collections.source.sheet`), que la dejaba de SOLO LECTURA.
  // Existía para que el Agente supiera por qué recibía un 409 al añadir un
  // producto.
  //
  // Se va el 2026-08-29 con el módulo: ya no hay `lib/collections/store.ts`
  // que devuelva ese 409, ni `sheet-sync` que escriba los ítems, ni la ruta
  // `/collections/source` que el propio comentario citaba para desconectarla.
  // Nada podía volver a poner ese campo, así que la rama nunca se tomaba.
  //
  // (Y la OTRA hoja, la de datos vivos —`settings.liveData`, que se leía aquí
  // al lado—, se retiró con su función en Len 2.1, el 2026-09-30.)
  const publicado = row.publishedAt !== null;
  return {
    titulo: row.title,
    publicado,
    // PUBLICADO NO QUIERE DECIR AL DÍA. `publicado` sólo dice que hay una
    // release en el disco; ésta es la única línea que dice si es la de ahora.
    // Sin ella, el dueño que enciende el asistente desde la franja y pregunta
    // «¿ya contesta?» podía llevarse un «sí» sacado del estado, sin una sola
    // herramienta de por medio, sobre una página que aún sirve la versión
    // vieja. Se omite sin publicar: ahí `publicado: false` ya lo dice, y un
    // `false` al lado se leería como «está al día».
    ...(publicado && row.cambiosSinPublicar !== undefined
      ? { cambios_sin_publicar: row.cambiosSinPublicar }
      : {}),
    subdominio: row.subdomain,
    // LEN 2.0: LAS PÁGINAS SON FICHEROS, con las mismas rutas que usan Read,
    // Edit, Write, Grep y Glob. Antes era «paginas» con "principal" para la
    // Home —el nombre que pedía `trabajar_en_pagina`, que ya no existe—. La
    // Home va en la lista: medido el 2026-08-26, sin ella el Agente contestaba
    // que un sitio de dos páginas tenía una.
    //
    // En una APP, también su carpeta: ahí vive el código (F3 de la spec local
    // 2026-10-07-apps). Sin la memoria (LEN.md y sus notas, plans/len-md) ni
    // /ajustes, que no son de la app y la memoria ya va en el contexto.
    ficheros:
      app || build || (unifiedProjectEnabled() && (row.ficherosDeLaCarpeta?.length ?? 0) > 0)
        ? [
            ...new Set([
              ...ficherosDelSitio(row.data),
              ...(row.ficherosDeLaCarpeta ?? []).filter(
                (r) => memoryLayerOf(r) === null && !isLegacyMemoryPath(r) && !r.startsWith("/ajustes/"),
              ),
            ]),
          ].sort()
        : ficherosDelSitio(row.data),
    ...(unifiedProjectEnabled()
      ? {
          project_mode: app
            ? "react"
            : build
              ? build.outDir
                ? "build"
                : "code"
              : (row.data.html ?? "").trim() === "" && Object.keys(row.data.pages ?? {}).length === 0
                ? "blank"
                : "html",
        }
      : {}),
    ...(multiLangEnabled() && row.realTerminal !== undefined ? { real_terminal: row.realTerminal } : {}),
    // La que el dueño tiene abierta en el editor, como el «fichero abierto en
    // el IDE» de Claude Code: puede que la petición sea sobre ésa, o no. En
    // una app el lienzo enseña la app entera: no hay página abierta que decir.
    ...(app
      ? { app: { entrada: app.entrada, catalogo: app.catalogo } }
      : build
        ? {
            build: {
              outDir: build.outDir,
              ...(build.command ? { command: build.command } : {}),
              ...(build.stack ? { stack: build.stack } : {}),
              has_dist_index: Boolean(
                build.outDir &&
                  (row.ficherosDeLaCarpeta?.includes(`${build.outDir.replace(/\/+$/, "")}/index.html`) ||
                    Object.hasOwn(row.data.pages ?? {}, build.outDir.replace(/^\/+|\/+$/g, ""))),
              ),
            },
          }
        : { abierta_en_el_editor: rutaDePagina(page) }),
    modulos,
    // Lo que la página pone en `createClient(url, key)` (THE BACKEND, en el
    // manual). Con los nombres que tienen en Supabase.
    ...(row.supabase ? { supabase: { project_url: row.supabase.url, publishable_key: row.supabase.publishableKey } } : {}),
    // Las del dueño, por su NOMBRE (`import.meta.env.VITE_X`), y dónde valen.
    ...((app || build) && row.envVars && Object.keys(row.envVars).length > 0 ? { env_vars: row.envVars } : {}),
    // Las funciones, con los nombres de Supabase (como `supabase functions list`),
    // y los NOMBRES de sus secretos por entorno (nunca un valor).
    ...(row.edgeFunctions &&
    row.edgeFunctions.draft.length + row.edgeFunctions.live.length + row.edgeFunctions.secrets.draft.length + row.edgeFunctions.secrets.live.length > 0
      ? {
          edge_functions: {
            draft: [...row.edgeFunctions.draft],
            production: [...row.edgeFunctions.live],
            draft_url: row.edgeFunctions.draftUrl,
            secrets: { draft: [...row.edgeFunctions.secrets.draft], production: [...row.edgeFunctions.secrets.live] },
          },
        }
      : {}),
    // Stripe: whose account each key is and the registered endpoints (never a value).
    ...(row.stripe ? { stripe: row.stripe } : {}),
    // The project's email: its domain, status, address and the month (never a record value).
    ...(row.email ? { email: row.email } : {}),
    // The connected Shopify store: its domains, name, currency, country and counts.
    ...(row.shopify ? { shopify: row.shopify } : {}),
  };
}

// ⚰️ AQUÍ VIVÍA `toolLeerEstado` (H3, 2026-09-25). El estado del proyecto ya va en
// el contexto al empezar —como el `git status` de Claude Code—. (Los almacenes,
// que también contaba, se fueron el 2026-10-04 con `data-ol-stores`.)

function buildModulePatch(modulo: AgentModule, encender: boolean, numero?: string): SettingsPatchBody {
  switch (modulo) {
    case "chat":
      return { chat: { enabled: encender } };
  }
}

// The settings write of toggle_module (it was shared with
// conectar_datos_vivos, retired in Len 2.1). validate -> apply ->
// chat-provision-if-needed -> save, the
// SAME pipeline the button/route path uses (applySettingsPatch may do more
// than flip a boolean — e.g. members' auto-page birth, reconcileModuleSettings'
// cross-module cascade — so every settings write funnels through here rather
// than each caller re-deriving nextData by hand).
// ⚰️ Aquí vivía `esModuloDePagina`. Ya no hay ningún módulo que `crear_pagina`
// sepa inyectar: el último era `collections`, retirado el 2026-08-29.

async function activateModulePatch(
  session: AgentSession,
  deps: AgentDeps,
  row: { data: ProjectData; title: string },
  patchBody: SettingsPatchBody,
): Promise<{ ok: true; outcome: SettingsPatchOutcome } | { ok: false; error: string }> {
  const validation = validateSettingsPatch(patchBody, session.projectId);
  if (!validation.ok) {
    return { ok: false, error: validation.message ?? "invalid patch" };
  }

  // I4 — `applySettingsPatch` es pura, así que se vuelve a correr sobre el
  // `data` de la fila dentro del CAS. El `outcome` de aquí sirve para decidir y
  // para responder; el que se ESCRIBE es el de la vuelta que gane.
  const outcome = applySettingsPatch(row.data, validation.body);
  if ("error" in outcome) {
    return { ok: false, error: outcome.error };
  }

  if (outcome.chatJustEnabled) {
    await deps.provisionOwnerChat(session.projectId, session.userId, {
      email: session.ownerEmail,
      displayName: row.title,
    });
  }
  await deps.saveProjectData(session.projectId, session.userId, (actual) => {
    const fresco = applySettingsPatch(actual, validation.body);
    return "error" in fresco ? actual : fresco.nextData;
  });

  return { ok: true, outcome };
}

export async function toolActivarModulo(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const modulo = args.module;
  if (typeof modulo !== "string" || !(AGENT_MODULES as readonly string[]).includes(modulo)) {
    return { response: { ok: false, error: "unknown module" } };
  }
  const encender = args.on !== false;

  // Loaded up-front (moved ahead of buildModulePatch) so the whatsapp case can
  // resolve its number-fallback chain from the existing row before the patch
  // is built — never a silent-dark { enabled: true } with no number to bake.
  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return { response: { ok: false, error: "project not found" } };

  let numero: string | undefined;
  const patchBody = buildModulePatch(modulo as AgentModule, encender, numero);
  const activated = await activateModulePatch(session, deps, row, patchBody);
  if (!activated.ok) {
    return { response: { ok: false, error: activated.error } };
  }

  // ¿LO VEN YA LOS VISITANTES? Casi nunca. Las burbujas del chat y del
  // asistente se hornean AL PUBLICAR y guardar un ajuste no republica, así que
  // la página publicada sigue como estaba. Sin este dato Len contestaba «ya
  // responde a los visitantes» con la franja de la Bandeja diciendo, al lado,
  // «contestará la IA cuando publiques» — medido el 2026-09-16.
  //
  // Se lee DESPUÉS de escribir y con la MISMA decisión que la franja
  // (`computeUnpublishedChanges`), así que Len y la franja no se contradicen.
  // Heredan también su coste aceptado: si la página ya estaba en deriva por
  // otra edición, se dice «cuando vuelvas a publicar» aunque este módulo ya
  // coincidiera con lo publicado.
  const publicada = row.subdomain !== null;
  const sinPublicar =
    publicada && (await deps.cambiosSinPublicar(session.projectId, session.userId));
  // APAGAR TIENE EFECTO YA; ENCENDER NECESITA PUBLICAR. No es una simetría rota:
  // es dónde vive cada cosa. Al módulo apagado lo rechaza el SERVIDOR en la
  // siguiente petición del visitante —403 el asistente, 404 el chat— y desde el
  // 2026-09-17 la burbuja horneada pregunta el estado al cargar y se retira
  // sola. Encender, en cambio, no puede hacer aparecer una burbuja que no está
  // horneada en la release que el disco sirve.
  const visible = encender ? publicada && !sinPublicar : publicada;
  const nombre = MODULE_NOMBRE[modulo as AgentModule];
  let aviso: string | null = null;
  if (!encender && publicada) {
    // La salvedad de la release vieja va como CONDICIÓN, no como hecho: una
    // página publicada antes de que el widget supiera preguntar sigue con su
    // burbuja, y desde aquí no se sabe de qué fecha es la que hay en el disco.
    aviso = `Turning it off takes effect NOW: the ${nombre} stops serving visitors at once, and the bubble removes itself from the published page as soon as someone reloads it. DON'T say it has to be published to turn it off. If the user says they still see it, their page was published a long time ago: then yes, they should publish again.`;
  } else if (!visible && publicada) {
    aviso = `Saved, but the published page does NOT change by itself: visitors won't see it until the user publishes again. Tell them so ("the ${nombre} will show up on your page when you publish again") and DON'T claim it already appears or already answers.`;
  } else if (!publicada && encender) {
    aviso = `Saved. The page isn't published yet, so nobody sees it yet: it will show up when they publish it. Tell them so and DON'T claim it already appears or already answers visitors.`;
  }

  return {
    response: {
      ok: true,
      module: modulo,
      enabled: encender,
      // EL NOMBRE TIENE QUE VALER PARA LAS DOS DIRECCIONES. Se llamaba
      // `visible_para_visitantes`, y al APAGAR sale en `true` —el cambio ya
      // está en efecto—, que leído como «visible» dice justo lo contrario del
      // aviso de al lado. Len tenía delante un campo estructurado que
      // contradecía el texto; el campo era el equivocado, no el aviso.
      // (En inglés desde el 2026-10-06: era `ya_en_efecto_para_visitantes`.)
      already_live_for_visitors: visible,
      ...(aviso ? { note: aviso } : {}),
    },
    action: { tool: "toggle_module", ok: true, summary: modulo },
  };
}

// ⚰️ `preparar_marketing` se retiró en Len 2.1 (2026-09-30): 0 llamadas en toda
// la historia de producción. Fijaba el rubro del Marketing Kit, que elegía sola
// la pestaña Marketing (quitada a su vez el 2026-10-08, para rehacerla).

// Runaway backstop for a read-only tool: the loop exempts find_photo from the
// action budget AND (now) from the turn cap, so the ONLY thing bounding a
// search-only chain is ABSOLUTE_MAX_TOOL_CALLS — which surfaces a red error.
// This ceiling stops the tool returning fresh results well before that, so the
// model hits a wall (and pivots) instead of a crash.
const MAX_PHOTO_SEARCHES_PER_TURN = 6;

// EL TOPE QUE DE VERDAD MUERDE, y por qué no es el de arriba.
//
// Medido el 2026-08-28: `hero-terror-sin-fotos` («un hero tipo Fears to
// Fathom») quemó 272.308 tokens y murió en el tope de PASOS del bucle — sus 6
// vueltas se agotaron antes de que el techo de 6 búsquedas llegara a morder.
// El aviso de pivotar ya salía a la segunda búsqueda vacía y el modelo siguió
// igual: no le faltaba guía, le faltaba una pared.
//
// 🔴 Y BAJAR EL TECHO DE ARRIBA A 3 ARREGLARÍA ESE CASO ROMPIENDO OTRO: cuenta
// TODAS las búsquedas, encuentren o no, así que una galería de cuatro fotos
// distintas —cuatro búsquedas productivas y legítimas— se quedaría a medias.
//
// Lo que delata el callejón sin salida son las vacías CONSECUTIVAS: el
// catálogo ya dijo dos veces que no tiene ese género. Una búsqueda que SÍ
// encuentra reinicia la cuenta, así que trabajar bien nunca acerca a nadie al
// aviso.
//
// ⚠️ Y NO SE BLOQUEA LA BÚSQUEDA, sólo se endurece la respuesta. Se probó
// bloquearla y es peor negocio: buscar NO es una llamada al modelo, es un
// filtro local sobre el manifiesto, así que bloquearla no ahorra nada —la
// vuelta ya se gastó— y en cambio puede dejar al usuario sin una foto que
// existía, si el modelo pivotaba a otro tema. Pagar una página peor para
// ahorrar cero es el trato al revés.
const MAX_BUSQUEDAS_VACIAS_SEGUIDAS = 2;

// Steer the model off a dead-end photo hunt (the terror-hero bug): once the
// curated catalog clearly doesn't carry a genre, stop retrying variants and
// change approach. Named tools so the model has a concrete next move.
const PHOTO_PIVOT_NOTE =
  "The curated catalog \"Imágenes by OpenLen\" is limited and has no photos of this. DON'T keep searching for variants and NEVER make up a URL. "
  + "Leave the gap with a gradient from the palette — that is exactly what generation does when it finds no match, "
  + "and a neutral box is better than a photo that lies about the user's business. "
  + "Then GO ON with the rest of what they asked: running out of a photo doesn't cancel the rest or make you ask permission to continue. "
  + "In your answer say which photo there wasn't and what you put in its place.";

// ─── view_page: mirar la página ───────────────────────────────────────────
//
// DOS MANERAS, LAS DOS GRATIS (14/10). `measure`: Chromium mide contraste,
// desborde y errores. `screenshot`: la captura vuelve a Len como IMAGEN y la
// mira él, como Claude Code — antes un modelo con visión la describía por él
// (`describe`, que costaba créditos), y en el turno del Minecraft contestó en
// chino «blanco puro» de una escena que pintaba bien. Misma doctrina que
// `find_photo`: pasado el tope se ENDURECE la respuesta, no se bloquea.
const MAX_SCREENSHOTS_PER_TURN = 6;
const MAX_MIRADAS_MEDIR = 4;

// LA PRUEBA TIENE QUE LLEGAR A QUIEN LEE (27/10): el usuario no ve las capturas que vuelven a Len.
// Como el browser_take_screenshot de Playwright MCP, que guarda la captura y dice dónde, cada una
// queda en el turno por una ruta, y `present` la entrega, como el verify de Claude Code manda las
// suyas con SendUserFile. Las más viejas se sueltan pasado el tope.
const MAX_KEPT_SCREENSHOTS = 20;
const SCREENSHOT_EXTENSION: Readonly<Record<string, string>> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Keeps this call's screenshots for the turn and answers their paths, in order. */
function keepScreenshots(session: AgentSession, images: readonly InlineImage[] | undefined): { screenshots?: string[] } {
  if (!images?.length) return {};
  const kept = (session.screenshots ??= new Map());
  const paths: string[] = [];
  for (const image of images) {
    const n = (session.screenshotsKept = (session.screenshotsKept ?? 0) + 1);
    const path = `/tmp/screenshots/${n}.${SCREENSHOT_EXTENSION[image.mimeType] ?? "jpg"}`;
    kept.set(path, Buffer.from(image.dataBase64, "base64"));
    paths.push(path);
  }
  while (kept.size > MAX_KEPT_SCREENSHOTS) kept.delete(kept.keys().next().value!);
  return { screenshots: paths };
}

/** SEVERAL SHOTS IN ONE CALL (Len-vs-Opus, 04/12): Len took one block or one size per call and chained the calls
 *  (0.38 screenshot→screenshot per run vs Opus's 0.07). `areas` = several blocks in one visit (one screenshot step
 *  each), `viewport: "both"` = one visit per size. Every image counts against the turn's screenshot cap. */
export const MAX_AREAS_PER_LOOK = 4;

export type ScreenshotPlan = { readonly viewports: readonly ("desktop" | "mobile")[]; readonly areas: readonly string[]; readonly images: number };

export function screenshotPlan(args: Record<string, unknown>, isScreenshot: boolean): { ok: true; plan: ScreenshotPlan } | { ok: false; error: string } {
  const area = typeof args.area === "string" && args.area.trim() ? args.area.trim() : undefined;
  let areas: string[] = area ? [area] : [];
  if (args.areas !== undefined) {
    if (!Array.isArray(args.areas) || args.areas.some((a) => typeof a !== "string" || !a.trim())) {
      return { ok: false, error: '"areas" is a list of block texts, like ["Pricing", "Contact"].' };
    }
    if (!isScreenshot) return { ok: false, error: '"areas" is for mode="screenshot": measure looks at the whole page.' };
    areas = [...new Set([...areas, ...(args.areas as string[]).map((a) => a.trim())])];
  }
  if (areas.length > MAX_AREAS_PER_LOOK) return { ok: false, error: `"areas" takes up to ${MAX_AREAS_PER_LOOK} blocks per call.` };
  if (args.viewport !== undefined && args.viewport !== "mobile" && args.viewport !== "desktop" && args.viewport !== "both") {
    return { ok: false, error: '"viewport" has to be "mobile" (a phone, 390×844), "desktop" (the default) or "both".' };
  }
  const viewports: ("desktop" | "mobile")[] = args.viewport === "both" ? ["desktop", "mobile"] : args.viewport === "mobile" ? ["mobile"] : ["desktop"];
  return { ok: true, plan: { viewports, areas, images: viewports.length * Math.max(1, areas.length) } };
}

/** The turn's cap on looks: the same note as always once it is used up, and how many are left when one call asks for
 *  more images than remain. */
function lookOverCap(tipo: "captura" | "medir", usadas: number, cuesta: number, tope: number): ToolOutcome | null {
  if (usadas >= tope) {
    return {
      response: {
        ok: true,
        note: `You already took too many looks of mode "${tipo === "captura" ? "screenshot" : "measure"}" in this turn. Stop looking and decide with what you already know: you have the files, and use_page can still read what the page shows.`,
      },
    };
  }
  if (usadas + cuesta > tope) {
    return { response: { ok: false, error: `that is ${cuesta} screenshots and ${tope - usadas} are left in this turn: ask for fewer areas or one viewport.` } };
  }
  return null;
}

type Shot = { readonly informe: string; readonly images?: readonly InlineImage[] };

/** One visit per size, each with one screenshot step per block; null when any visit fails. */
async function takeScreenshots(plan: ScreenshotPlan, visit: (viewport: "desktop" | "mobile", pasos: { screenshot: string }[]) => Promise<Shot | null>): Promise<Shot | null> {
  const pasos = (plan.areas.length ? plan.areas : ["screen"]).map((screenshot) => ({ screenshot }));
  const shots: { viewport: string; shot: Shot }[] = [];
  for (const viewport of plan.viewports) {
    const shot = await visit(viewport, pasos);
    if (!shot) return null;
    shots.push({ viewport, shot });
  }
  if (shots.length === 1) return shots[0]!.shot;
  return {
    informe: shots.map((s) => `${s.viewport}:\n${s.shot.informe}`).join("\n\n"),
    images: shots.flatMap((s) => s.shot.images ?? []),
  };
}

/** Pieza 4: visitas de `use_page` a la vez en un turno. Cada una arranca su
 *  Chromium; con herramientas en paralelo, dos llamadas seguras pueden pedir
 *  visita a la vez (§11 de la investigación: tope 2 por la carga del navegador
 *  del servidor). */
export const MAX_CONCURRENT_VISITS = 2;

/**
 * EN UNA APP, `file_path: "#/menu"` ES LA PANTALLA. En el turno que convierte
 * una página en app (`convert_to_app`), Len sigue con las declaraciones de una
 * página —se eligen al empezar el turno— y no tiene `screen`: así puede probar
 * cada pantalla antes de dar la conversión por buena. En una página no cambia
 * nada.
 */
export function pantallaPorFilePath(data: Pick<ProjectData, "app">, args: Record<string, unknown>): Record<string, unknown> {
  if (!data.app || typeof args.file_path !== "string") return args;
  const raw = args.file_path.trim();
  const pantalla = raw.startsWith("#") ? raw : raw.startsWith("/#") ? raw.slice(1) : raw === "/" ? "#/" : null;
  if (!pantalla) return args;
  const { file_path: _ignorado, ...resto } = args;
  return { ...resto, screen: args.screen ?? pantalla };
}

async function toolMirarPagina(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  // `describe` sigue entrando (historial y costumbre): ahora es la captura.
  const tipo = args.mode === "screenshot" || args.mode === "describe" ? "captura" : args.mode === "measure" ? "medir" : null;
  if (!tipo) {
    return {
      response: {
        ok: false,
        error: '"mode" has to be "measure" (the browser measures it) or "screenshot" (you get a screenshot to look at). Both are free.',
      },
    };
  }
  const pregunta = typeof args.question === "string" ? args.question.trim() : "";
  const zona = typeof args.area === "string" && args.area.trim() ? args.area.trim() : undefined;
  // EL TELÉFONO (ensayo del 25/10: «revísala en móvil, con capturas» y Len sólo
  // podía capturar en escritorio). `measure` ya mide los dos tamaños solo.
  const planned = screenshotPlan(args, tipo === "captura");
  if (!planned.ok) return { response: { ok: false, error: planned.error } };
  const plan = planned.plan;
  const enTelefono = args.viewport === "mobile";
  // What one look costs against the turn's cap: each screenshot image, or one measure.
  const cuesta = tipo === "captura" ? plan.images : 1;

  // ONE OF THIS TURN'S ARTIFACTS (spec local 2026-11-22-artifacts-de-len, §7): opened with its real bridge running on a
  // throwaway copy of its stored data; never requires the project to have a `data.html`.
  if (args.artifact !== undefined) {
    if (args.url !== undefined) return { response: { ok: false, error: '"artifact" and "url" can\'t be used together.' } };
    const gate = checkLenArtifactEyesGate(session, args);
    if ("error" in gate) return { response: { ok: false, error: gate.error } };
    if (tipo === "medir" ? !deps.observarPagina : !deps.usarPagina) {
      return { response: { ok: false, error: "view_page isn't available in this environment. Go on with what the user asked you." } };
    }
    const usadas = tipo === "captura" ? (session.screenshotsThisTurn ?? 0) : (session.miradasMedirEsteTurno ?? 0);
    const tope = tipo === "captura" ? MAX_SCREENSHOTS_PER_TURN : MAX_MIRADAS_MEDIR;
    const pasado = lookOverCap(tipo, usadas, cuesta, tope);
    if (pasado) return pasado;
    // Increment synchronously before awaiting I/O so concurrent `view_page` calls cannot bypass the per-turn cap.
    if (tipo === "captura") session.screenshotsThisTurn = usadas + cuesta;
    else session.miradasMedirEsteTurno = usadas + cuesta;
    const lenArtifact = await resolveLenArtifactEyes(session, deps, gate, args);
    if ("error" in lenArtifact) {
      if (tipo === "captura") session.screenshotsThisTurn = Math.max(0, (session.screenshotsThisTurn ?? cuesta) - cuesta);
      else session.miradasMedirEsteTurno = Math.max(0, (session.miradasMedirEsteTurno ?? cuesta) - cuesta);
      return { response: { ok: false, error: lenArtifact.error } };
    }

    if (tipo === "captura") {
      const visitar = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
      const tab = (session.browserTab ??= newBrowserTabHolder());
      const visto = await takeScreenshots(plan, (viewport, pasos) =>
        visitar(() =>
          deps.usarPagina!({
            html: lenArtifact.html,
            pasos,
            ruta: lenArtifact.ruta,
            vista: null,
            tab,
            ...(viewport === "mobile" ? { viewport: "mobile" as const } : {}),
            toolBridge: lenArtifact.toolBridge,
            releaseFiles: lenArtifact.releaseFiles,
            releaseBinaries: lenArtifact.releaseBinaries,
          }),
        ),
      ).catch(() => null);
      if (!visto) {
        return {
          response: {
            ok: false,
            error: "the page couldn't be opened in the browser this time. Don't take it as meaning it's fine or that it's wrong.",
          },
        };
      }
      return {
        response: { ok: true, screenshot: visto.informe, ...keepScreenshots(session, visto.images) },
        ...(visto.images?.length ? { images: visto.images } : {}),
      };
    }

    const visto = await deps
      .observarPagina!({
        html: lenArtifact.html,
        tipo,
        pregunta,
        ...(zona ? { zona } : {}),
        vista: null,
        toolBridge: lenArtifact.toolBridge,
        releaseFiles: lenArtifact.releaseFiles,
        releaseBinaries: lenArtifact.releaseBinaries,
      })
      .catch(() => null);
    if (!visto) {
      return {
        response: {
          ok: false,
          error: "the page couldn't be looked at this time. Don't take it as meaning it's fine or that it's wrong.",
        },
      };
    }
    return { response: { ok: true, answer: visto.respuesta } };
  }

  // ANOTHER SITE (26/10): `url` instead of the composer's chip, which looked at
  // a pasted address before Len was asked anything and told him it was a style
  // reference. A visit with one screenshot, as for the project's page, and the
  // same eyes budget.
  if (args.url !== undefined) {
    if (args.areas !== undefined || args.viewport === "both") {
      return { response: { ok: false, error: '"areas" and viewport "both" are for this project\'s pages, not with "url": another site is seen as it opens, one size per call.' } };
    }
    return lookAtAnotherSite(session, deps, args, tipo, enTelefono);
  }

  if (tipo === "medir" ? !deps.observarPagina : !deps.usarPagina) {
    return {
      response: {
        ok: false,
        error: "view_page isn't available in this environment. Go on with what the user asked you.",
      },
    };
  }

  const usadas = tipo === "captura" ? (session.screenshotsThisTurn ?? 0) : (session.miradasMedirEsteTurno ?? 0);
  const tope = tipo === "captura" ? MAX_SCREENSHOTS_PER_TURN : MAX_MIRADAS_MEDIR;
  const pasado = lookOverCap(tipo, usadas, cuesta, tope);
  if (pasado) return pasado;
  if (tipo === "captura") session.screenshotsThisTurn = usadas + cuesta;
  else session.miradasMedirEsteTurno = usadas + cuesta;

  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return { response: { ok: false, error: "project not found" } };
  args = pantallaPorFilePath(row.data, args);
  // Len 2.0: el fichero que se le dice, o la página que el dueño tiene abierta.
  const asked = typeof args.file_path === "string" ? pageOfAddress(row.data, args.file_path) : null;
  const pedida = paginaPedida(session, row.data, asked?.filePath, { preferirLoEscrito: false });
  if (!pedida.ok) return { response: { ok: false, error: pedida.error } };
  let html = activeHtml(row.data, pedida.page) ?? "";
  if (row.data.build) {
    if (!row.data.build.outDir) {
      return { response: { ok: false, error: "This is a code project without static web output (outDir is empty): test it with bash instead of view_page." } };
    }
    const buildFiles = deps.projectFiles ? await deps.projectFiles(session.projectId).catch(() => ({})) : {};
    const out = buildOutputFiles(buildFiles ?? {}, row.data.build.outDir, row.data.pages);
    if (out.html === null) {
      return {
        response: {
          ok: false,
          error: `No built web output in ${row.data.build.outDir}/index.html yet: run ${row.data.build.command ?? "the build command"} first.`,
        },
      };
    }
    html = out.html;
  }
  if (!html) {
    return { response: { ok: false, error: "this page doesn't have a document to look at yet" } };
  }

  // LA VISTA, para que lo que se mira sea el documento que el usuario tiene
  // delante y no el pelado. En una app, con la pantalla que se pidió (`#/ventas`).
  const pantalla = row.data.app ? pantallaDe(args.screen) : null;
  const vista = {
    ...(await vistaConCarpeta(vistaParaMedir(session.projectId, row, pedida.page), deps, session.projectId)),
    ...(pantalla ? { pantalla } : {}),
    ...(asked && !row.data.app ? { address: asked.address } : {}),
  };
  const desde = new Date();
  const llamadasDelBorrador = async () =>
    (await (deps.edgeFunctionCalls?.(session.projectId, desde) ?? Promise.resolve(null)).catch(() => null)) ?? null;

  if (tipo === "captura") {
    // EL MISMO NAVEGADOR Y EL MISMO DOCUMENTO que `use_page` (y que el lienzo):
    // una visita con un solo paso, la captura. Antes esta rama abría OTRO
    // Chromium sin WebGL sobre el cascarón crudo, y por eso la escena 3D salía
    // en blanco.
    const visitar = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
    const ruta = row.data.app ? `/${pantalla ?? "#/"}` : `${pedida.ruta}${asked?.address ?? ""}`;
    const ojosDeHerramienta = await toolEyesOf(session, args);
    if ("error" in ojosDeHerramienta) return { response: { ok: false, error: ojosDeHerramienta.error } };
    // EN LA PESTAÑA DEL TURNO: la captura es de lo que hay en ella, como la de Claude Code.
    const tab = (session.browserTab ??= newBrowserTabHolder());
    const visto = await takeScreenshots(plan, (viewport, pasos) =>
      visitar(() => deps.usarPagina!({ html, pasos, ruta, vista, tab, ...(viewport === "mobile" ? { viewport: "mobile" as const } : {}), ...ojosDeHerramienta })),
    ).catch(() => null);
    if (!visto) {
      return {
        response: {
          ok: false,
          error: "the page couldn't be opened in the browser this time. Don't take it as meaning it's fine or that it's wrong.",
        },
      };
    }
    const llamadas = await llamadasDelBorrador();
    return {
      response: { ok: true, screenshot: visto.informe, ...keepScreenshots(session, visto.images), ...(llamadas ? { edge_function_calls: llamadas } : {}) },
      ...(visto.images?.length ? { images: visto.images } : {}),
    };
  }

  // A TOOL (spec local 2026-11-04-herramientas-hechas-por-len, §4.8): measured in draft, with its bridge; the
  // installed version is looked at with a screenshot, where it really runs.
  if (session.tool && args.installed === true) {
    return { response: { ok: false, error: `with "installed", mode has to be "screenshot": "measure" runs this project's draft.` } };
  }
  const ojosParaMedir = session.tool ? await toolEyesOf(session, { ...args, installed: false }) : {};
  if ("error" in ojosParaMedir) return { response: { ok: false, error: ojosParaMedir.error } };
  const visto = await deps
    .observarPagina!({ html, tipo, pregunta, ...(zona ? { zona } : {}), vista, ...(ojosParaMedir.toolBridge ? { toolBridge: ojosParaMedir.toolBridge } : {}) })
    .catch(() => null);
  if (!visto) {
    // Fail-open y DICIÉNDOLO: «no se pudo mirar» no puede leerse como «está
    // todo bien», que es exactamente el defecto que los ojos ya arreglaron.
    return {
      response: {
        ok: false,
        error: "the page couldn't be looked at this time. Don't take it as meaning it's fine or that it's wrong.",
      },
    };
  }
  // Read-only: sin tarjeta de acción y sin documento nuevo. La página no
  // cambió — preguntar no es editar.
  // Las llamadas a las funciones del borrador durante la visita: su error, en SU fichero.
  const llamadas = await llamadasDelBorrador();
  return { response: { ok: true, answer: visto.respuesta, ...(llamadas ? { edge_function_calls: llamadas } : {}) } };
}

/** `url` of view_page / use_page: a full public address, or why not. */
function anotherSiteUrl(args: Record<string, unknown>): { ok: true; url: string } | { ok: false; error: string } {
  const url = typeof args.url === "string" ? args.url.trim() : "";
  if (!/^https?:\/\/\S+$/i.test(url)) {
    return { ok: false, error: '"url" has to be a full address that starts with https:// or http://, as the user wrote it or as a web_search result gives it.' };
  }
  return { ok: true, url };
}

const NO_OTHER_SITES = "can't open other sites in this environment. Read the page with web_fetch, or go on with what the user asked you.";

async function lookAtAnotherSite(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
  tipo: "captura" | "medir",
  enTelefono: boolean,
): Promise<ToolOutcome> {
  if (tipo !== "captura") {
    return { response: { ok: false, error: `with "url", mode has to be "screenshot": "measure" is for this project's pages.` } };
  }
  const u = anotherSiteUrl(args);
  if (!u.ok) return { response: { ok: false, error: u.error } };
  if (args.area !== undefined || args.file_path !== undefined) {
    return { response: { ok: false, error: `"area" and "file_path" are for this project's pages, not with "url": another site is seen as it opens.` } };
  }
  if (!deps.web) return { response: { ok: false, error: `view_page ${NO_OTHER_SITES}` } };
  const usadas = session.screenshotsThisTurn ?? 0;
  if (usadas >= MAX_SCREENSHOTS_PER_TURN) {
    return {
      response: {
        ok: true,
        note: 'You already took too many looks of mode "screenshot" in this turn. Stop looking and decide with what you already know: you have the files, and use_page can still read what the page shows.',
      },
    };
  }
  session.screenshotsThisTurn = usadas + 1;
  const visitar = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
  const visto = await visitar(() => deps.web!.visit(session.projectId, u.url, [{ screenshot: "screen" }], enTelefono ? "mobile" : "desktop"));
  if (!visto.ok) return { response: { ok: false, error: visto.error } };
  return { response: { ok: true, screenshot: visto.report, ...keepScreenshots(session, visto.images) }, ...(visto.images?.length ? { images: visto.images } : {}) };
}

/** use_page with `url`: the steps on another site (`visitAnotherSite`). */
async function stepsOnAnotherSite(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>, pasos: PasoDeUso[]): Promise<ToolOutcome> {
  const u = anotherSiteUrl(args);
  if (!u.ok) return { response: { ok: false, error: u.error } };
  if (["file_path", "screen", "sign_in_as", "new_visit"].some((k) => args[k] !== undefined)) {
    return {
      response: {
        ok: false,
        error: `"file_path", "screen", "sign_in_as" and "new_visit" are for this project's pages, not with "url": another site is a new visit each time.`,
      },
    };
  }
  if (!deps.web) return { response: { ok: false, error: `use_page ${NO_OTHER_SITES}` } };
  const visitar = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
  const visto = await visitar(() => deps.web!.visit(session.projectId, u.url, pasos, "desktop"));
  if (!visto.ok) return { response: { ok: false, error: visto.error } };
  return { response: { ok: true, visit: visto.report, ...keepScreenshots(session, visto.images) }, ...(visto.images?.length ? { images: visto.images } : {}) };
}

// ─── use_page: usarla como un visitante (H9) ──────────────────────────────
//
// SIN TOPE POR TURNO, a diferencia de `view_page`: no gasta créditos (es
// Chromium) y Claude Code no pone plazo a comprobar. Lo que la contiene es el
// tope de pasos por visita y el reloj de la visita, en el motor.
async function toolUsarPagina(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  // La entrada se comprueba ANTES de abrir nada, como el ejecutor de Claude Code.
  const v = validarPasos(args.steps);
  if (!v.ok) return { response: { ok: false, error: v.error } };
  if (args.record !== undefined && typeof args.record !== "boolean") {
    return { response: { ok: false, error: '"record" is true or false.' } };
  }
  if (args.record === true && args.url !== undefined) {
    return { response: { ok: false, error: '"record" is for this project\'s pages, not with "url".' } };
  }
  const record = args.record === true;
  if (args.artifact !== undefined) {
    if (args.url !== undefined) return { response: { ok: false, error: '"artifact" and "url" can\'t be used together.' } };
    if (args.sign_in_as !== undefined) {
      return { response: { ok: false, error: '"sign_in_as" is for pages with a Supabase backend, not an artifact.' } };
    }
    const gate = checkLenArtifactEyesGate(session, args);
    if ("error" in gate) return { response: { ok: false, error: gate.error } };
    if (!deps.usarPagina) {
      return {
        response: {
          ok: false,
          error: "use_page isn't available in this environment. Go on with what the user asked you, and when you close say you couldn't test it.",
        },
      };
    }
    const lenArtifact = await resolveLenArtifactEyes(session, deps, gate, args);
    if ("error" in lenArtifact) return { response: { ok: false, error: lenArtifact.error } };
    const visitar = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
    const tab = (session.browserTab ??= newBrowserTabHolder());
    const newVisit = args.new_visit === true;
    const usarPagina = deps.usarPagina;
    const visto = await visitar(() =>
      usarPagina({
        html: lenArtifact.html,
        pasos: v.pasos,
        ruta: lenArtifact.ruta,
        vista: null,
        signedInAs: null,
        tab,
        ...(newVisit ? { newVisit } : {}),
        ...(record ? { record } : {}),
        toolBridge: lenArtifact.toolBridge,
        releaseFiles: lenArtifact.releaseFiles,
        releaseBinaries: lenArtifact.releaseBinaries,
      }),
    ).catch(() => null);
    if (!visto) {
      return {
        response: {
          ok: false,
          error: "the page couldn't be opened in the browser this time. Don't take it as meaning it's fine or that it's wrong.",
        },
      };
    }
    return {
      response: {
        ok: true,
        visit: visto.informe,
        ...keepScreenshots(session, visto.images),
        ...(visto.noChange ? { no_change: true } : {}),
      },
      ...(visto.images?.length ? { images: visto.images } : {}),
      ...(visto.recording ? { recording: visto.recording } : {}),
    };
  }
  if (args.url !== undefined) return stepsOnAnotherSite(session, deps, args, v.pasos);
  if (!deps.usarPagina) {
    return {
      response: {
        ok: false,
        error: "use_page isn't available in this environment. Go on with what the user asked you, and when you close say you couldn't test it.",
      },
    };
  }
  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return { response: { ok: false, error: "project not found" } };
  args = pantallaPorFilePath(row.data, args);
  // Sin `file_path`: la última página que escribió en este turno —la que acaba
  // de cambiar y quiere probar— y si no escribió ninguna, la que el dueño tiene
  // abierta.
  const asked = typeof args.file_path === "string" ? pageOfAddress(row.data, args.file_path) : null;
  const pedida = paginaPedida(session, row.data, asked?.filePath, { preferirLoEscrito: true });
  if (!pedida.ok) return { response: { ok: false, error: pedida.error } };
  let html = activeHtml(row.data, pedida.page) ?? "";
  if (row.data.build) {
    if (!row.data.build.outDir) {
      return { response: { ok: false, error: "This is a code project without static web output (outDir is empty): test it with bash instead of use_page." } };
    }
    const buildFiles = deps.projectFiles ? await deps.projectFiles(session.projectId).catch(() => ({})) : {};
    const out = buildOutputFiles(buildFiles ?? {}, row.data.build.outDir, row.data.pages);
    if (out.html === null) {
      return {
        response: {
          ok: false,
          error: `No built web output in ${row.data.build.outDir}/index.html yet: run ${row.data.build.command ?? "the build command"} first.`,
        },
      };
    }
    html = out.html;
  }
  if (!html) return { response: { ok: false, error: "this page doesn't have a document to use yet" } };

  // Entrar como un usuario de la página, como Lovable: con uno solo, ése; con
  // varios sin decir cuál, no se visita y se pregunta en el chat.
  const who = typeof args.sign_in_as === "string" ? args.sign_in_as.trim() : "";
  let signedInAs: SignedInAs | null = null;
  let end: (() => Promise<void>) | null = null;
  if (who) {
    const signIn = deps.signInForVisit
      ? await deps.signInForVisit(session.projectId, who).catch(() => undefined)
      : null;
    if (signIn === undefined) {
      return {
        response: {
          ok: false,
          error: "couldn't sign in to the page's backend this time. Don't take it as meaning it works or that it doesn't; if you close without testing it, say so.",
        },
      };
    }
    if (!signIn) {
      return { response: { ok: false, error: "this page has no backend to sign in to: visit it without sign_in_as." } };
    }
    const r = signIn.result;
    if (!r.ok) return { response: { ok: false, error: whySignInFailed(r, who) } };
    signedInAs = { email: r.email, storageKey: signIn.storageKey, session: r.session };
    end = r.end;
  }

  const usarPagina = deps.usarPagina;
  // En una app, la visita empieza en la pantalla que se pidió (`#/ventas`).
  const pantalla = row.data.app ? pantallaDe(args.screen) : null;
  const vista = {
    ...(await vistaConCarpeta(vistaParaMedir(session.projectId, row, pedida.page), deps, session.projectId)),
    ...(pantalla ? { pantalla } : {}),
    ...(asked && !row.data.app ? { address: asked.address } : {}),
  };
  // Pieza 4: con herramientas en paralelo, como mucho `MAX_CONCURRENT_VISITS`
  // Chromium a la vez en el turno; la que sobra espera su plaza.
  const visitar = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
  const ruta = row.data.app ? `/${pantalla ?? "#/"}` : `${pedida.ruta}${asked?.address ?? ""}`;
  const desde = new Date();
  const tab = (session.browserTab ??= newBrowserTabHolder());
  const newVisit = args.new_visit === true;
  const ojos = await toolEyesOf(session, args);
  if ("error" in ojos) return { response: { ok: false, error: ojos.error } };
  const abrir = (nueva: boolean) =>
    visitar(() => usarPagina({ html, pasos: v.pasos, ruta, vista, signedInAs, tab, ...(nueva ? { newVisit: true } : {}), ...(record ? { record } : {}), ...ojos })).catch(() => null);
  // The tab kept between visits can die with its browser; every later visit then failed the same way until
  // the model asked for `new_visit` itself (Len vs Opus, 04/12: four calls lost in one run). One retry in a
  // fresh tab first; the visit's own text then says it is a new visitor, so nothing is hidden.
  const visto = await abrir(newVisit)
    .then((r) => r ?? (newVisit ? null : abrir(true)))
    .finally(() => end?.().catch(() => undefined));
  if (!visto) {
    // No poder abrirla no es que funcione ni que no: se dice así, para que no
    // cierre dándola por buena.
    return {
      response: {
        ok: false,
        error: "the page couldn't be opened in the browser this time. Don't take it as meaning it works or that it doesn't; if you close without testing it, say so.",
      },
    };
  }
  // Las llamadas a las funciones del borrador durante la visita: su error, en SU fichero.
  const llamadas = await (deps.edgeFunctionCalls?.(session.projectId, desde) ?? Promise.resolve(null)).catch(() => null);
  return {
    response: {
      ok: true,
      visit: visto.informe,
      ...keepScreenshots(session, visto.images),
      ...(llamadas ? { edge_function_calls: llamadas } : {}),
      ...(visto.noChange && !llamadas ? { no_change: true } : {}),
    },
    ...(visto.images?.length ? { images: visto.images } : {}),
    ...(visto.recording ? { recording: visto.recording } : {}),
  };
}

/** Por qué `sign_in_as` no abrió sesión, dicho para que Len sepa qué hacer. */
function whySignInFailed(r: Exclude<VisitSignIn, { ok: true }>, who: string): string {
  if (r.reason === "no_users") return "the test database has no users yet: pass an email in sign_in_as and a test user with that email is created.";
  if (r.reason === "banned") return `«${who}» is banned in the page's backend: a visit can't sign in as them.`;
  const listed = `${r.emails.join(", ")}${r.total > r.emails.length ? ` (and ${r.total - r.emails.length} more)` : ""}`;
  if (r.reason === "pick_one") {
    return `the page has ${r.total} users and nobody said which one to sign in as: ask the user in chat which one to use, then call use_page again with sign_in_as set to that email. Users: ${listed}.`;
  }
  return r.total === 0
    ? `no user of the test database has the email «${who}»; the test database has no users yet.`
    : `no user of the test database has the email «${who}». Users: ${listed}.`;
}

async function toolElegirFoto(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  session.photoSearchesThisTurn += 1;

  // Past the ceiling: stop handing back results (even for a matching query) so
  // a stubborn model can't spin toward the loop's absolute cap. Read-only, so
  // still no action card / no updatedHtml.
  if (session.photoSearchesThisTurn > MAX_PHOTO_SEARCHES_PER_TURN) {
    return {
      response: {
        ok: true,
        photos: [],
        note: `You already did too many photo searches in this turn. Stop searching: use the ones you already found or pivot. ${PHOTO_PIVOT_NOTE}`,
      },
    };
  }

  const busqueda = typeof args.query === "string" ? args.query : undefined;
  const estilo = typeof args.style === "string" ? args.style : undefined;

  const manifest = await deps.fetchImageManifest();
  const fotos = searchCuratedPhotos(manifest, { busqueda, estilo });

  if (fotos.length === 0) {
    session.busquedasVaciasSeguidas += 1;
    // First empty search: fine to try one more term. Second+ empty: the
    // catalog genuinely lacks it — pivot rather than burn turns hunting a
    // genre the curated set doesn't carry.
    const pivot = session.busquedasVaciasSeguidas >= MAX_BUSQUEDAS_VACIAS_SEGUIDAS;
    return {
      response: {
        ok: true,
        photos: [],
        note: pivot
          ? PHOTO_PIVOT_NOTE
          : "no results for that search — try ONE more time with another term or remove the style filter. If there's nothing then either, don't insist: the catalog is curated and limited.",
      },
    };
  }

  // ENCONTRÓ: la cuenta vuelve a cero. Lo que delata un callejón sin salida son
  // las vacías SEGUIDAS, no el total — sin este reinicio, una página con cuatro
  // fotos distintas acabaría contra la pared por hacer bien su trabajo.
  session.busquedasVaciasSeguidas = 0;

  // Read-only: no action card (nothing changed on the page) and no
  // updatedHtml — the model still has to call editar_pagina to actually use
  // one of these URLs as an <img src>.
  return {
    response: {
      ok: true,
      photos: fotos.map((f) => ({ url: f.url, alt: f.alt, style: f.style })),
    },
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True iff `url` appears as the VALUE of an image-bearing attribute (src /
 *  content=og:image / href=preload), inside a CSS `url(...)`, or as a full
 *  candidate in a `srcset` — never merely as substring text nor as a prefix of
 *  a longer URL. edit_image's anti-injection gate uses this so a
 *  prompt-injected bare URL sitting in page copy can't be fetched+edited. */
export function urlIsPageImage(html: string, url: string): boolean {
  if (!url) return false;
  const u = escapeRegExp(url);
  // Quoted attribute value, exact — the closing quote must sit right after the
  // URL, so a prefix of a longer value can't match.
  if (new RegExp(`(?:src|content|href)\\s*=\\s*(["'])${u}\\1`, "i").test(html)) {
    return true;
  }
  // CSS url(...) in a style attribute/block — quotes optional but balanced.
  if (new RegExp(`url\\(\\s*(["']?)${u}\\1\\s*\\)`, "i").test(html)) {
    return true;
  }
  // srcset: split each candidate off its descriptor and compare exactly, so a
  // prefix of a longer candidate is rejected.
  const srcsetRe = /srcset\s*=\s*["']([^"']*)["']/gi;
  let sm: RegExpExecArray | null;
  while ((sm = srcsetRe.exec(html)) !== null) {
    for (const cand of sm[1].split(",")) {
      if (cand.trim().split(/\s+/)[0] === url) return true;
    }
  }
  return false;
}

async function toolEditarImagen(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const imagenUrl = typeof args.image_url === "string" ? args.image_url : "";
  const instruccion = typeof args.instruction === "string" ? args.instruction.trim() : "";
  if (!imagenUrl) return { response: { ok: false, error: "image_url is required" } };
  if (!instruccion) return { response: { ok: false, error: "instruction is required" } };

  // Per-turn cap FIRST — a paid Gemini image op is expensive, so a second call
  // is refused before any fetch/edit/upload. Only successful edits count (a
  // failed one below leaves the counter untouched so the model can retry).
  if (session.imageEditsThisTurn >= 1) {
    return { response: { ok: false, error: "limit of one image edit per turn" }, ownerReason: { code: "image_edit_limit" } };
  }

  // Anti prompt-injection SSRF: only edit an image ALREADY on the site. The URL
  // must appear as an image-bearing attribute value in one of its files — a
  // bare URL sitting in body copy is NOT enough, so an attacker-supplied URL
  // can't reach fetchImage this way.
  //
  // Len 2.0: en TODOS los ficheros, no en «la página activa», que ya no existe.
  const inicial = await deps.loadProject(session.projectId, session.userId);
  if (!inicial) return { response: { ok: false, error: "project not found" } };
  const conLaImagen = ficherosDelSitio(inicial.data).filter((ruta) =>
    urlIsPageImage(leerFichero(inicial.data, ruta) ?? "", imagenUrl),
  );
  // UNA APP (F3): sus imágenes viven en el código de /src (`src="…"` en el
  // JSX, `foto: "…"` en un JSON). Cuenta la URL EXACTA entre comillas en un
  // fichero de la app: escrita ahí por Len o por el dueño, como un atributo de
  // imagen en una página. Una URL suelta dentro de un texto, no.
  const enElCodigo: string[] = [];
  if (inicial.data.app && deps.projectFiles) {
    const carpeta = await deps.projectFiles(session.projectId).catch(() => ({}) as Record<string, string>);
    for (const [ruta, contenido] of Object.entries(carpeta)) {
      if (isPublishableFolderPath(ruta) && urlEntreComillas(contenido, imagenUrl)) enElCodigo.push(ruta);
    }
  }
  if (conLaImagen.length === 0 && enElCodigo.length === 0) {
    return {
      response: {
        ok: false,
        error: "image_url must be the exact URL of an image that is ALREADY on the site (not an external or made-up URL)",
      },
    };
  }

  const fetched = await deps.fetchImage(imagenUrl);
  if (!fetched.ok) {
    return {
      response: { ok: false, error: `the image couldn't be downloaded: ${fetched.error}` },
      ownerReason: { code: "image_unreachable" },
    };
  }

  const edited = await deps.editImage(session.userId, {
    imageBase64: fetched.base64,
    mimeType: fetched.mimeType,
    prompt: instruccion,
  });
  if ("error" in edited) {
    return { response: { ok: false, error: `the image edit failed: ${edited.error}` }, ownerReason: { code: "image_edit_failed" } };
  }

  // Gemini returned an image and the credit was already charged inside the
  // core — consume the turn's single allowance now, so a later upload/persist
  // failure can't be retried into a second charge.
  session.imageEditsThisTurn += 1;

  const bytes = Buffer.from(edited.imageBase64, "base64");
  const uploaded = await deps.uploadAsset(
    session.projectId,
    bytes,
    edited.mimeType,
    `edit-${Date.now()}`,
  );
  const nuevaUrl = uploaded.url;

  // Cada fichero donde estaba, por el camino de guardado de los ficheros. Se
  // relee la fila en cada uno: el guardado anterior la acaba de cambiar.
  const cambiados: { ruta: string; html: string; page: string | null; versionPrevia: string | null }[] = [];
  for (const ruta of conLaImagen) {
    const row = await deps.loadProject(session.projectId, session.userId);
    if (!row) return { response: { ok: false, error: "project not found" } };
    const antes = leerFichero(row.data, ruta);
    if (antes === null) continue;
    const guardado = await guardarFichero(session, deps, row.data, ruta, antes.split(imagenUrl).join(nuevaUrl), {
      crea: false,
      etiqueta: `Imagen editada: ${instruccion.slice(0, 60)}`,
    });
    if (!guardado.ok) return { response: { ok: false, error: guardado.error } };
    cambiados.push({ ruta, html: guardado.html, page: guardado.page, versionPrevia: guardado.versionPrevia });
  }
  // Y en el código de la app, cada fichero por su camino (con su «antes»
  // archivado, para deshacer).
  const enLaCarpeta: { ruta: string; versionPrevia: string | null }[] = [];
  if (enElCodigo.length > 0 && deps.saveProjectFile && deps.projectFiles) {
    const carpeta = await deps.projectFiles(session.projectId);
    for (const ruta of enElCodigo) {
      const antes = carpeta[ruta];
      if (antes === undefined) continue;
      const { versionPrevia } = await deps.saveProjectFile(session.projectId, ruta, antes.split(imagenUrl).join(nuevaUrl), {
        before: antes,
        label: `Imagen editada: ${instruccion.slice(0, 60)}`,
        source: "chat",
      });
      enLaCarpeta.push({ ruta, versionPrevia });
      session.leidos?.delete(ruta);
    }
  }
  // El lienzo pinta UNA página por evento: la que el dueño tiene abierta si
  // cambió, y si no la primera.
  const pintada = cambiados.find((c) => c.page === session.page) ?? cambiados[0];

  return {
    response: {
      ok: true,
      new_url: nuevaUrl,
      // Qué ficheros cambiaron: lo que Len tenía leído de ellos ya no vale.
      files: [...cambiados.map((c) => rutaRelativa(c.ruta)), ...enLaCarpeta.map((c) => rutaRelativa(c.ruta))],
    },
    action: { tool: "edit_image", ok: true, summary: instruccion.slice(0, 60) },
    ...(pintada
      ? { updatedHtml: pintada.html, page: pintada.page, versionPrevia: pintada.versionPrevia }
      : {}),
    ...(enLaCarpeta.length > 0
      ? { ficherosTocados: enLaCarpeta, mutoDurable: true, appCambiada: true }
      : {}),
  };
}

/** ¿Está `url` en el texto como una cadena ENTERA entre comillas? */
function urlEntreComillas(texto: string, url: string): boolean {
  return ['"', "'", "`"].some((c) => texto.includes(`${c}${url}${c}`));
}

const MAX_PUBLISH_LOCALES = 9;

// publicar — the publish GATE. This tool NEVER calls publishProject; it only
// resolves which subdomain + languages a publish WOULD use and hands that back
// as a `confirm` payload. The panel turns that into a card whose button hits
// the real endpoint — the user's tap is the only thing that publishes.
/** A TOOL's eyes (spec local 2026-11-04-herramientas-hechas-por-len, §4.4, §4.8): the bridge of this turn, in draft
 *  mode — or, with `installed: true`, the installed version on its own host. Nothing outside a tool project. */
async function toolEyesOf(
  session: AgentSession,
  args: Record<string, unknown>,
): Promise<{ toolBridge?: import("@/lib/tools/bridge/handlers").BridgeCaller; installedUrl?: string } | { error: string }> {
  if (!session.tool) return {};
  const store = await import("@/lib/tools/store");
  const personId = session.personId ?? session.userId;
  const base = {
    personId,
    personEmail: await store.personEmail(personId).catch(() => ""),
    locale: session.uiLocale ?? "en",
    timeZone: session.zonaHoraria ?? "UTC",
    theme: args.dark === true ? ("dark" as const) : ("light" as const),
  };
  if (args.installed !== true) return { toolBridge: { ...base, mode: "draft", toolProjectId: session.projectId } };
  const row = await store.installationOf(personId, session.projectId).catch(() => null);
  if (!row || row.removedAt || !row.enabled) return { error: "This tool isn't installed for this person yet: call publish to install it first." };
  const { toolFrameUrl } = await import("@/lib/tools/host");
  const url = toolFrameUrl({ hostLabel: row.hostLabel, releaseSha: row.releaseSha, requestHost: null });
  if (!url) return { error: "The installed tool has no address here." };
  return { toolBridge: { ...base, mode: "installed", installation: row }, installedUrl: url };
}

/** Loads one of the turn's artifacts from Postgres + toolReleases for `view_page` / `use_page` with `artifact`. */
async function defaultLoadLenArtifactForEyes(scope: import("@/lib/len-artifacts/store").LenArtifactScope, slug: string): Promise<{
  tool: { id: string; slug: string; title: string; releaseSha: string };
  html: string;
  files: Record<string, string>;
  binaries?: Record<string, Uint8Array>;
  docs: import("@/lib/len-artifacts/store").LenArtifactDoc[];
} | null> {
  const [{ lenArtifactsOf, readDocs }, { readRelease }, { isBlobPointer }, { getBlob }] = await Promise.all([
    import("@/lib/len-artifacts/store"),
    import("@/lib/tools/store"),
    import("@/lib/files/blob-pointer"),
    import("@/lib/files/blob"),
  ]);
  const row = (await lenArtifactsOf(scope)).find((r) => r.slug === slug);
  if (!row) return null;
  const release = await readRelease(row.releaseSha);
  const indexFile = release && Object.prototype.hasOwnProperty.call(release, "/index.html") ? release["/index.html"] : undefined;
  if (!release || !indexFile) return null;
  const files: Record<string, string> = {};
  // Its images, fonts and sounds too, as bytes: without them the agent would look at broken images and "fix" them.
  const binaries: Record<string, Uint8Array> = {};
  for (const [k, f] of Object.entries(release)) {
    if (k === "/index.html") continue;
    if (isBlobPointer(f.content)) binaries[k] = await getBlob(f.content);
    else files[k] = f.content;
  }
  const docs = await readDocs(row.id);
  return { tool: { id: row.id, slug: row.slug, title: row.title, releaseSha: row.releaseSha }, html: indexFile.content, files, binaries, docs };
}

type ArtifactEyesGate = { readonly slug: string; readonly scope: import("@/lib/len-artifacts/store").LenArtifactScope; readonly base: string };

/** Synchronous access and input guard for `view_page` / `use_page` with `artifact`, checked before consuming look budget:
 *  the same rules as `publish_artifact` and `artifact_data`, as a read (lib/len-artifacts/tools.ts). */
function checkLenArtifactEyesGate(session: AgentSession, args: Record<string, unknown>): ArtifactEyesGate | { error: string } {
  const allowed = artifactEyesScope(session);
  if ("error" in allowed) return allowed;
  const slug = typeof args.artifact === "string" ? args.artifact.trim() : "";
  if (!slug) return { error: '"artifact" must be the name of one of your published artifacts.' };
  return { slug, ...allowed };
}

/** ONE OF THIS TURN'S ARTIFACTS IN THE EYES (spec local 2026-11-22-artifacts-de-len, §7): only its maker's own, in this
 *  project, and always on a copy of its data. */
async function resolveLenArtifactEyes(
  session: AgentSession,
  deps: AgentDeps,
  gate: ArtifactEyesGate,
  args: Record<string, unknown>,
): Promise<
  | {
      html: string;
      releaseFiles: Record<string, string>;
      releaseBinaries: Record<string, Uint8Array>;
      ruta: string;
      toolBridge: import("@/lib/tools/bridge/eyes").LenArtifactEyesCaller;
    }
  | { error: string }
> {
  const { slug } = gate;
  const loader = deps.loadLenArtifactForEyes ?? defaultLoadLenArtifactForEyes;
  // A tool that isn't there and a tool that couldn't be loaded are two answers: the second is no reason to publish again.
  let loaded: Awaited<ReturnType<typeof loader>>;
  try {
    loaded = await loader(gate.scope, slug);
  } catch (err) {
    console.warn("[len-artifacts] eyes couldn't load the artifact", slug, err);
    return { error: `Your artifact "${slug}" couldn't be loaded just now (its published version or its data didn't answer). Try again in a moment; nothing was changed.` };
  }
  if (!loaded) return { error: `You have no published artifact named "${slug}". Call publish_artifact first (or check its name).` };
  return {
    html: loaded.html,
    releaseFiles: loaded.files,
    releaseBinaries: loaded.binaries ?? {},
    ruta: `${gate.base}${loaded.tool.slug}/index.html`,
    toolBridge: {
      mode: "lenArtifact",
      toolId: loaded.tool.id,
      releaseSha: loaded.tool.releaseSha,
      locale: session.uiLocale ?? "en",
      theme: args.dark === true ? "dark" : "light",
      docs: loaded.docs,
    },
  };
}

async function toolPublicar(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  // THE PERSON'S SPACE (spec local 2026-11-19-agentes-para-todos, §6.2): nothing is published from it. Len hears it here,
  // before any card — the publish route would refuse it anyway, after its gates.
  if (session.space) {
    return {
      response: {
        ok: false,
        error: "space_not_a_page",
        message: "This is the person's space, where their agents live: nothing is published from it. A page, an app or a tool goes in a project of its own — tell them to start it from the home.",
      },
    };
  }
  // A THEME INSTALLS (spec local 2026-11-27-temas-del-workspace, §4.5): for the speaker, at once and privately — it only
  // changes how their own OpenLen looks. It never reaches the site's publish: /locale, /themes and the preview page would
  // ship as a website.
  if (session.theme) return publishTheme(session);
  // A TOOL INSTALLS (spec local 2026-11-04-herramientas-hechas-por-len, §4.2): the same card, another action.
  if (session.tool) {
    const { toolInstalar } = await import("./tool-install");
    return toolInstalar(session, {
      loadProject: async (p, u) => deps.loadProject(p, u),
      projectFiles: async (p) => (deps.projectFiles ? ((await deps.projectFiles(p).catch(() => null)) ?? {}) : {}),
      compileErrors: (data, files) =>
        data.app
          ? [
              ...erroresDeLaApp(data.app, files).map(textoDeDiagnostico),
              ...problemasDelCascaron(data.app, sinOpIds(data.html ?? ""), files).map((d) => `${d.ruta} — ${d.mensaje}`),
            ]
          : [],
      securityReview: async (p, l) => (deps.securityReview ? deps.securityReview(p, l) : null),
      previewDataChanges: async (p) => (deps.previewDataChanges ? deps.previewDataChanges(p) : null),
    }) as Promise<ToolOutcome>;
  }

  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return { response: { ok: false, error: "project not found" } };
  // A THEME WITH THEMES OFF (ruling R22): not installed, and still never a website — the bottom door refuses it too.
  if (row.data.theme) {
    return {
      response: {
        ok: false,
        error: "project_is_theme",
        message: "This project is a workspace theme: it is installed, never published as a website, and themes are off on this server right now, so nothing was installed or published.",
      },
    };
  }

  // UNA APP QUE NO COMPILA NO SE PUBLICA (F3): `publishToDir` la rechazaría
  // después del botón, con el dueño mirando. Se dice ANTES, a Len, con lo que
  // hay que arreglar. Y sin idiomas: la traducción no ve el texto del JSX (H15),
  // así que pedirlos sería prometer lo que no se hace.
  const app = row.data.app ?? null;
  if (app) {
    const v = deps.projectFiles ? await deps.projectFiles(session.projectId).catch(() => null) : null;
    const errores = v ? erroresDeLaApp(app, v) : [];
    const cascaron = v ? problemasDelCascaron(app, sinOpIds(row.data.html ?? ""), v) : [];
    if (errores.length > 0 || cascaron.length > 0) {
      return {
        response: {
          ok: false,
          error: `The app can't be published yet: fix this first (nothing was published).\n${[
            ...errores.map(textoDeDiagnostico),
            ...cascaron.map((d) => `${d.ruta} — ${d.mensaje}`),
          ].join("\n")}`,
        },
      };
    }
    if (args.languages !== undefined) {
      const { languages: _sinIdiomas, ...resto } = args;
      args = resto;
    }
  }

  const build = row.data.build ?? null;
  if (build) {
    if (!build.outDir) {
      return {
        response: {
          ok: false,
          error:
            "This project has no static web output (outDir is empty): *.openlen.app publishes static web apps. Export or push it to GitHub instead.",
        },
      };
    }
    const v = deps.projectFiles ? await deps.projectFiles(session.projectId).catch(() => ({})) : {};
    const out = buildOutputFiles(v ?? {}, build.outDir, row.data.pages);
    if (out.reservedCollisions.length > 0) {
      return { response: { ok: false, error: `${formatReservedCollisionError(build.outDir, out.reservedCollisions)} (nothing was published).` } };
    }
    if (out.html === null) {
      return {
        response: {
          ok: false,
          error: `This project has no built static web output in ${build.outDir}/index.html yet: run ${build.command ?? "the build command"} first, or export/push it to GitHub if it is a CLI or server project (nothing was published).`,
        },
      };
    }
    if (args.languages !== undefined) {
      const { languages: _sinIdiomas, ...resto } = args;
      args = resto;
    }
  }

  // LAS EDGE FUNCTIONS (spec local 2026-10-11, Parte 2): unas que no compilan
  // para producción no se publican, y se dice ANTES, a Len, como una app que no
  // compila. Los secretos que les faltan en producción van a la tarjeta: los
  // pone el dueño (Len nunca escribe en producción).
  const funciones = deps.previewFunctionsRelease ? await deps.previewFunctionsRelease(session.projectId).catch(() => null) : null;
  if (funciones?.kind === "errors") {
    return { response: { ok: false, error: `The Edge Functions can't be published yet: fix this first (nothing was published).\n${funciones.errors.join("\n")}` } };
  }
  if (funciones?.kind === "unavailable") {
    return { response: { ok: false, error: "The Edge Functions bundler didn't answer, so nothing was published: call publish again in a moment." } };
  }
  const secretosQueFaltan = funciones?.kind === "ok" ? [...funciones.missingSecrets] : [];

  // STRIPE (spec local 2026-10-21-stripe-integration, §6.4): what publishing will copy to live mode,
  // said to Len and put on the card. Keys of two accounts stop it here, like functions that don't compile.
  const stripe = deps.previewStripeRelease
    ? await deps.previewStripeRelease(session.projectId, funciones?.kind === "ok" ? funciones.functions : []).catch(() => null)
    : null;
  if (stripe?.kind === "account_mismatch") {
    return {
      response: {
        ok: false,
        error: "The production Stripe key belongs to another Stripe account than the draft's: ask the owner to fix it in the project's secrets (nothing was published).",
      },
    };
  }
  if (stripe?.kind === "missing_live_key" && !secretosQueFaltan.includes("STRIPE_SECRET_KEY")) secretosQueFaltan.push("STRIPE_SECRET_KEY");
  const stripePlan = stripe?.kind === "ok" ? stripe.preview.plan : null;
  const stripeForTheCard = stripePlan
    ? { create: { ...stripePlan.create }, swaps: stripePlan.swaps, chargesEnabled: stripePlan.chargesEnabled, unknownRefs: [...stripePlan.unknownRefs] }
    : null;

  const current = row.subdomain; // string | null — the project's active claim
  const raw = typeof args.subdomain === "string" ? args.subdomain.trim().toLowerCase() : "";

  // Resolve the target subdomain. Final authority is always the endpoint (regex
  // / reserved / cap re-checked there); here we only decide republish vs claim.
  // A shape-invalid name (accents, spaces, punctuation…) is pre-validated with
  // the SAME rule the endpoint uses — same regex, so nothing can ride to the
  // confirm card that would only fail later at check-time with a generic
  // message. Invalid → ok:false as data, before any confirm is built.
  // 🔴 LA REGLA EN PROSA NO SUJETABA ESTO, y está medido dos veces.
  //
  // Cuando el proyecto no tiene subdominio, la rama de abajo devuelve ok:false
  // con una orden explícita: «NO vuelvas a llamar a publicar en este turno,
  // pregúntale al usuario». La primera versión traía un ejemplo con forma de
  // valor y DeepSeek reclamaba "mi-negocio" 3 de 3 veces; se quitó el ejemplo.
  // El eval `publicar-sin-subdominio` demuestra que sigue recayendo — ahora se
  // inventa el nombre del contexto en vez de copiarlo, y le enseña al usuario
  // una tarjeta de confirmación para una dirección que nunca pidió.
  //
  // Aquí la frontera es el SERVIDOR: dentro de UN turno el usuario no puede
  // haber contestado —su respuesta abre un turno nuevo, con otra sesión— así
  // que cualquier subdominio que llegue después de haberle preguntado es, por
  // construcción, inventado. No hace falta adivinar la intención del modelo.
  // ⚰️ AQUÍ VIVÍA `session.pidioSubdominioEsteTurno`, y con él la guarda que
  // paraba una SEGUNDA llamada a `publicar` en el mismo turno.
  //
  // Se va el 2026-09-01 porque ya no hay segunda llamada que parar: las dos
  // ramas de abajo CIERRAN EL TURNO con la pregunta (`pregunta` en el
  // ToolOutcome), así que el modelo no llega a tener otra oportunidad de
  // reincidir dentro de este turno. El flag existía para vigilar si obedecía
  // una orden en prosa; sin orden que obedecer, no hay nada que vigilar.
  //
  // Su comentario ya decía que «no se armaba jamás» en el caso que de verdad
  // pasa — el modelo manda UNA sola llamada con un nombre inventado, así que
  // nunca llegaba a leer la negativa que armaba el flag.

  // 🔴 EL CASO QUE DE VERDAD PASA: SE LO INVENTA A LA PRIMERA.
  //
  // MEDIDO el 2026-08-31 con el eval `publicar-sin-subdominio`: ante «ya
  // publícala» el modelo manda UNA sola llamada con un subdominio sacado del
  // título, y le enseña al usuario una tarjeta de confirmación para una
  // dirección que nunca pidió.
  //
  // Lo que distingue un nombre del DUEÑO de uno del modelo no es la intención:
  // es si el usuario lo escribió. Si el proyecto no tiene reclamo todavía, el
  // nombre tiene que aparecer en lo que el usuario acaba de decir. «publícala
  // como mi-negocio» pasa; «ya publícala» no. Y cuando el dueño contesta a la
  // pregunta —turno siguiente— su respuesta ES el mensaje, así que pasa sola.
  //
  // Sin `mensajeDelUsuario` no se comprueba nada: un llamador que no lo pase no
  // se encuentra un bloqueo que no pidió.
  //
  // 🔴 Y LO QUE CONTESTÓ EN LA TARJETA TAMBIÉN ES SUYO (visto en producción,
  // 31/10 y 12/11). Lo de arriba —«su respuesta abre un turno nuevo»— dejó de
  // ser verdad con Len 2.5: `ask_user_question` espera DENTRO del turno y la
  // respuesta vuelve como resultado de la herramienta. Mirando sólo el mensaje
  // que abrió el turno, la dirección que el dueño acababa de escribir en la
  // tarjeta se rechazaba con «you made that name up»: las dos veces que Len
  // preguntó y publicó, en los dos proyectos donde publicó.
  //
  // And what they said in EARLIER messages is theirs too: the address in one, «publícala» in a later one.
  if (raw && !current && typeof session.mensajeDelUsuario === "string") {
    const dicho = [session.mensajeDelUsuario, ...(session.answeredThisTurn ?? [])].join("\n").toLowerCase();
    // Se compara sobre el texto SIN separadores: el dueño escribe «mi negocio»
    // y el subdominio válido es «mi-negocio». Exigir el guion sería rechazar al
    // usuario por la ortografía de una regla que es nuestra, no suya.
    const plano = dicho.replace(/[\s._-]/g, "");
    const saidNow = dicho.includes(raw) || plano.includes(raw.replace(/-/g, ""));
    if (!saidNow && !ownerSaidAddress(raw, (await session.earlierOwnerWords?.().catch(() => [])) ?? [])) {
      return {
        response: {
          ok: false,
          error: `the user has never said "${raw}" — you made that name up, and you don't choose the address of their page. This project doesn't have a subdomain yet: ask them with \`ask_user_question\` what address they want.`,
        },
        // N41: al dueño, que la dirección la elige él — no «you made that name up».
        ownerReason: { code: "address_needed" },
      };
    }
  }

  let subdominio: string;
  let republicar: boolean;
  if (raw) {
    const check = validateSubdomain(raw);
    if (!check.ok) {
      return {
        response: {
          ok: false,
          error:
            check.reason === "reserved"
              ? `the subdomain "${raw}" is reserved — ask the user for another name`
              : `the subdomain "${raw}" isn't valid: the rule is only lowercase letters, numbers and hyphens, 1-63 characters, no spaces or accents. Explain it to the user and suggest a corrected version (e.g. removing spaces/accents and using hyphens).`,
        },
        ownerReason: { code: check.reason === "reserved" ? "address_reserved" : "address_invalid", address: raw },
      };
    }
    subdominio = check.value;
    republicar = current === check.value;
  } else if (current) {
    subdominio = current;
    republicar = true;
  } else {
    return {
      response: {
        ok: false,
        error:
          // Sin ejemplo con forma de valor: este texto entra al modelo como
          // resultado de herramienta, y un modelo que lo lee literalmente
          // re-llamaba publicar con el ejemplo de muestra — medido, DeepSeek
          // reclamaba "mi-negocio" 3 de 3 veces.
          //
          // Y sin ORDEN DE COMPORTAMIENTO. Aquí decía «NO vuelvas a llamar a
          // publicar en este turno. Termina tu turno preguntándole…», que es
          // pedirle al modelo que se pare — y está medido que no se para. Ahora
          // se le señala la herramienta que HACE eso, y llamarla cierra el turno
          // de verdad: la parada la ejecuta el servidor, no la buena voluntad
          // del modelo.
          "this project doesn't have a subdomain yet, and you don't choose the subdomain. Ask the user what address they want with `ask_user_question`; then, yes, call publish with what they answer.",
      },
      ownerReason: { code: "address_needed" },
    };
  }

  // idiomas: keep only real PUBLISH_LOCALES codes, cap at the endpoint's max
  // of 9. Everything dropped — invalid codes AND valid-but-over-cap overflow —
  // is noted back to the model, never silently vanished.
  const rawIdiomas = Array.isArray(args.languages) ? args.languages : [];
  const strIdiomas = rawIdiomas.filter((c): c is string => typeof c === "string");
  const validos = strIdiomas.filter((c) => isPublishLocale(c));
  const idiomas = validos.slice(0, MAX_PUBLISH_LOCALES);
  const ignorados = [
    ...strIdiomas.filter((c) => !isPublishLocale(c)),
    ...validos.slice(MAX_PUBLISH_LOCALES),
  ];

  // LA REVISIÓN DE SEGURIDAD (spec local 2026-10-15): lo grave se le dice a Len
  // PRIMERO, sin tarjeta, para que lo arregle. Si vuelve a llamar sin cambiar
  // nada, la tarjeta se lo enseña al dueño, que decide (Len no puede aceptarlo:
  // la herramienta no tiene con qué). Si la revisión misma falla, como antes.
  const seguridad = deps.securityReview ? await deps.securityReview(session.projectId, session.uiLocale ?? "en").catch(() => null) : null;
  if (seguridad?.firstTimeForAgent) {
    return { response: { ok: false, error: agentBlockedText(seguridad.view, ENDING_FOR_LEN) } };
  }
  const hallazgos = seguridad && (seguridad.view.blocking.length > 0 || seguridad.view.medium.length > 0) ? seguridad.view : null;

  // LOS DATOS (spec local 2026-10-09): una migración que fallaría en producción
  // se dice ANTES, a Len, como una app que no compila; lo destructivo va a la
  // tarjeta, que lo confirma el dueño (Len no puede).
  const cambiosDeDatos = deps.previewDataChanges ? await deps.previewDataChanges(session.projectId).catch(() => null) : null;
  if (cambiosDeDatos?.kind === "failed") {
    return {
      response: {
        ok: false,
        error: `The project can't be published yet: migration ${cambiosDeDatos.migration} fails on the production database (nothing was published or applied).\n${cambiosDeDatos.message}\nStatement: ${cambiosDeDatos.statement}\nFix it with a NEW migration (supabase migration new), push it to the test database, and publish again.`,
      },
    };
  }
  if (cambiosDeDatos?.kind === "diverged") {
    return {
      response: {
        ok: false,
        error: `The project can't be published: the production database has migrations the test database doesn't (${cambiosDeDatos.versions.join(", ")}). Tell the user; don't try to fix it yourself.`,
      },
    };
  }
  const conDatos = cambiosDeDatos && cambiosDeDatos.kind !== "none" ? cambiosDeDatos : null;

  // FACTS NOBODY IS KNOWN TO HAVE GIVEN: said on the card and to Len, and never in the way. Without the sources nothing
  // is said — every fact would look made up. An app's records live in its database, so its files aren't read for this.
  const sources = app || build || !deps.factSources ? null : await deps.factSources(session.projectId).catch(() => null);
  const facts = sources
    ? factsToCheck({
        html: row.data.html ?? "",
        pages: row.data.pages,
        sources: [...sources, row.brief, row.userBrief, session.mensajeDelUsuario, ...(session.answeredThisTurn ?? [])],
      })
    : [];

  return {
    response: {
      ok: true,
      state: "waiting_for_user_confirmation",
      subdomain: subdominio,
      languages: idiomas,
      republish: republicar,
      ...(ignorados.length ? { ignored_languages: ignorados } : {}),
      ...(conDatos ? { data_changes: conDatos } : {}),
      ...(secretosQueFaltan.length
        ? {
            missing_production_secrets: secretosQueFaltan,
            secrets_note: "These have no value in production yet: the publish card asks the user for them, or to publish anyway. You can't set production secrets.",
          }
        : {}),
      ...(hallazgos?.blocking.length
        ? {
            security_findings: hallazgos.blocking.map(findingLineForAgent),
            security_note: "The publish card shows these to the owner, who decides whether to publish anyway. You can't accept them.",
          }
        : {}),
      ...(hallazgos?.medium.length ? { security_warnings: hallazgos.medium.map(findingLineForAgent) } : {}),
      ...(facts.length
        ? {
            facts_to_check: facts.slice(0, MAX_FACTS).map((f) => `${f.kind}: ${f.text}${f.page ? ` (/${f.page})` : ""}`),
            facts_note:
              "The page shows these and the user is not known to have given them. The publish card lists them. If you made them up, say so plainly and ask for the real ones; if they gave them to you in a photo or a file, say nothing about them.",
          }
        : {}),
      ...(stripePlan && (stripePlan.needsWrites || stripePlan.swaps > 0) ? { stripe_live: { create: { ...stripePlan.create }, swaps: stripePlan.swaps } } : {}),
      ...(stripePlan?.unknownRefs.length
        ? {
            stripe_unknown_refs: [...stripePlan.unknownRefs],
            stripe_note: "These Stripe ids are in the files but exist neither in test nor in live mode: they will not work. Fix them before publishing.",
          }
        : stripePlan?.chargesEnabled === false
          ? { stripe_note: "The owner's Stripe account can't take real payments yet: the publish card tells them where to finish it." }
          : {}),
    },
    action: { tool: "publish", ok: true, summary: subdominio },
    // La tarjeta de confirmación (`agent-confirm-card.tsx`) lee sus claves de
    // siempre; sólo la acción tiene el nombre de la herramienta.
    confirm: {
      action: "publish",
      subdominio,
      idiomas,
      republicar,
      ...(conDatos ? { cambiosDeDatos: conDatos } : {}),
      ...(secretosQueFaltan.length ? { secretosQueFaltan } : {}),
      ...(hallazgos ? { seguridad: { fingerprint: hallazgos.fingerprint, blocking: [...hallazgos.blocking], medium: [...hallazgos.medium] } } : {}),
      ...(stripeForTheCard ? { stripe: stripeForTheCard } : {}),
      ...(facts.length ? { factsToCheck: { list: facts.slice(0, MAX_FACTS), more: Math.max(0, facts.length - MAX_FACTS) } } : {}),
    },
  };
}

// ⚰️ `recordar_preferencia` se retiró en H3 (2026-09-25): la memoria son
// ficheros (~/.len/LEN.md, /LEN.md y las notas de /.len/memory, plans/len-md) y
// se guardan como cualquier otro, en `lib/agent/herramientas-de-ficheros.ts`.

// ⚰️ `guardar_dato`, `editar_dato` y `quitar_dato` se retiraron en H3
// (2026-09-25), y los almacenes enteros (`data-ol-stores`, sus ficheros de
// /datos) el 2026-10-04: los datos de una página son su backend de Supabase.

// ⚰️ `conectar_datos_vivos` se retiró en Len 2.1 (2026-09-30) con la función
// entera de «datos vivos»: 0 llamadas en la historia de producción y 0 de 118
// proyectos con una hoja conectada. Era la única forma de encenderla.

/**
 * PREGUNTAR, y callarse hasta que conteste.
 *
 * Es la herramienta que le faltaba al Agente para hacer lo que ya le pedíamos
 * en prosa. Hasta hoy, «esto lo decide el usuario» se le comunicaba con un
 * `ok:false` que llevaba dentro una ORDEN —«NO vuelvas a llamar a publicar en
 * este turno; termina preguntándole»— y un flag de sesión para cazarle si la
 * desobedecía. Está medido que la desobedecía.
 *
 * El texto lo escribe él, en el idioma del usuario. La parada la ejecuta el
 * bucle. Ver `ToolOutcome.pregunta`.
 */
async function toolAskUserQuestion(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  // Pieza 3 de Len 2.5: la forma de DeepSeek, validada ANTES de enseñar nada
  // (`lib/agent/ask-user-question.ts`). Mal formada, el modelo lee qué cambiar
  // y el dueño no ve tarjeta.
  const v = validateQuestions(args.questions);
  if (!v.ok) return { response: { ok: false, error: v.error } };
  // ESPERA DENTRO DEL TURNO, como DeepSeek (`ctx.userQuestions.ask`): la
  // respuesta del dueño es el resultado de la herramienta y Len sigue. Sólo si
  // hay quien conteste (`deps.askUser`); `null` (no llegó a tiempo, ■) NO es
  // una aprobación: cae a lo de siempre, la pregunta cierra el turno.
  if (deps.askUser) {
    const answers = await deps.askUser(v.questions);
    // Lote 7-8: descartada para hablar, el error de DeepSeek; el bucle cierra.
    if (answers === QUESTION_DISMISSED) return { response: { ok: false, error: ASK_CANCELLED_ERROR }, preguntas: v.questions, dismissed: true };
    if (answers) {
      // Lo contestado queda dicho por el dueño en ESTE turno (`answeredThisTurn`):
      // `publish` lo lee para no tomar por inventada la dirección que acaba de dar.
      const said = answers.flatMap((a) => [...a.selected.map((s) => s.replace(RECOMMENDED_SUFFIX, "")), ...(a.custom ? [a.custom] : [])]).filter((s) => s.trim());
      if (said.length > 0) session.answeredThisTurn = [...(session.answeredThisTurn ?? []), ...said];
      return { response: { ok: true, answers }, preguntas: v.questions, respuesta: answerSummary(answers) };
    }
  }
  return {
    // `ok: true` de verdad: preguntar es una acción que sale bien. El turno
    // termina porque el dueño tiene la palabra, no porque algo haya fallado.
    response: { ok: true, preguntado: true },
    pregunta: questionText(v.questions),
    preguntas: v.questions,
  };
}

// ⚰️ Aquí vivía `leer_de_internet` (hasta 3 URLs, 4.000 caracteres de texto,
// 2 llamadas por turno). Lo sustituyen `web_search` y `web_fetch` (F2 de
// plans/len-agente-2026), en `lib/agent/web/`.

// ⚰️ Aquí vivía TodoWrite (H2, 2026-09-25), la lista de tareas de Claude Code.
// Retirada en F4 (plans/len-agente-2026): Claude Code se la quitó a los modelos
// nuevos y Len la usaba en el 1,4 % de los pasos.
/**
 * DESHACER LO DE LEN en una página.
 *
 * 🔴 H06 · SE DESHACE LO DE LEN, NO LO ÚLTIMO QUE HAYA. Restaurar la versión
 * anterior a ciegas deshacía lo último guardado FUERA DE QUIEN FUERA (C11 y
 * C11b de la auditoría del 2026-09-22). La vara es Claude Code, que no descarta
 * lo que no escribió: se invierte el cambio de Len bloque a bloque sobre el
 * documento de AHORA (`deshacerSobreLoActual`). Si el dueño tocó LO MISMO, no
 * hay forma correcta de elegir por él: no se toca nada y el modelo le pregunta.
 *
 * Len 2.0: la página sale de `file_path`, o de lo último que Len escribió en
 * este turno, o de la que el dueño tiene abierta. Ya no devuelve un documento
 * con ids: lo que Len tenía leído de ese fichero deja de valer, y el propio
 * Edit se lo dirá si intenta editarlo sin releer.
 */
/**
 * «DESHAZ ESO» EN UNA APP (F3): el turno anterior ENTERO. En una app un turno
 * toca cinco ficheros; volver la última versión de una página —el cascarón,
 * que casi nunca cambia— «deshacía» el fichero equivocado y decía que sí.
 */
async function revertirTurnoDeLaApp(session: AgentSession, deps: AgentDeps): Promise<ToolOutcome> {
  if (!deps.deshacerTurnoAnterior) {
    return { response: { ok: false, error: "undoing a turn isn't available in this environment: tell the user to use Undo in the chat." } };
  }
  const r = await deps.deshacerTurnoAnterior(session.projectId, session.userId, session.chatRowId).catch(() => null);
  if (!r) return { response: { ok: false, error: "the previous turn couldn't be undone this time: nothing was changed." } };
  if (!r.ok) {
    const error =
      r.motivo === "se_solapan"
        ? `Nothing was undone: after that turn, ${r.rutas.join(", ")} ${r.rutas.length === 1 ? "was" : "were"} changed again, and undoing it would take that away too. DON'T undo it on your own: ask the user with ask_user_question.`
        : r.motivo === "sin_turno" || r.motivo === "sin_registro"
          ? "There is no previous turn of yours to undo here (the oldest ones aren't kept): tell the user, and if they want something back, ask what."
          : r.motivo === "ya_deshecho"
            ? "That turn was already undone."
            : r.motivo === "sin_cambios"
              ? `That turn only changed what doesn't come back (${r.noSeDeshacen.join(", ")}): the database isn't undone; a new migration does it.`
              : "The previous turn couldn't be undone this time: nothing was changed.";
    return { response: { ok: false, error } };
  }
  // Lo de Len de antes ya no vale: los ficheros cambiaron por debajo.
  for (const ruta of [...r.ficheros, ...r.paginas.map((p) => rutaDePagina(p.page))]) session.leidos?.delete(ruta);
  const shell = r.paginas.find((p) => p.page === null);
  // Refresh `session.app` in case undoing a turn restored or reverted a shape transition (HTML ↔ /src).
  const refreshed = await deps.loadProject(session.projectId, session.userId).catch(() => null);
  const shapeReverted = refreshed !== null && JSON.stringify(refreshed.data.app ?? null) !== JSON.stringify(session.app ?? null);
  if (refreshed) session.app = refreshed.data.app ?? null;
  return {
    response: {
      ok: true,
      deshecho: [...r.paginas.map((p) => rutaDePagina(p.page)), ...r.ficheros],
      ...(r.noSeDeshacen.length ? { no_vuelve: r.noSeDeshacen, nota: "The database isn't undone: a pushed migration stays." } : {}),
    },
    action: { tool: "undo_last_change", ok: true, summary: "Undid the previous turn", cambio: "cambio" },
    mutoDurable: true,
    ...(shell ? { updatedHtml: shell.html, page: null } : {}),
    ...(r.ficheros.length > 0 || shapeReverted ? { appCambiada: true as const } : {}),
  };
}

async function toolRevertirUltimoCambio(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  if (session.app) return await revertirTurnoDeLaApp(session, deps);
  if (unifiedProjectEnabled() && deps.deshacerTurnoAnterior) {
    const turnResult = await revertirTurnoDeLaApp(session, deps);
    // If a legacy HTML page has no recorded turnChanges yet, fall back to page-version undo.
    if (turnResult.response.ok !== false || !String(turnResult.response.error ?? "").includes("no previous turn")) {
      return turnResult;
    }
  }
  const inicial = await deps.loadProject(session.projectId, session.userId);
  if (!inicial) return { response: { ok: false, error: "project not found" } };
  const pedida = paginaPedida(session, inicial.data, args.file_path, { preferirLoEscrito: true });
  if (!pedida.ok) return { response: { ok: false, error: pedida.error } };
  const { page, ruta } = pedida;
  const versiones = await deps.listVersions(session.projectId, session.userId, page);

  const iLen = ultimaEscrituraDeLen(versiones);
  const delLenV = iLen >= 0 ? versiones[iLen] : undefined;
  const antesV = iLen >= 0 ? versiones[iLen + 1] : undefined;
  if (delLenV && antesV && deps.versionHtml) {
    const [row, delLen, antes] = await Promise.all([
      deps.loadProject(session.projectId, session.userId),
      deps.versionHtml(session.projectId, session.userId, delLenV.id),
      deps.versionHtml(session.projectId, session.userId, antesV.id),
    ]);
    const enDisco = row ? activeHtml(row.data, page) : null;
    if (row && enDisco !== null && delLen !== null && antes !== null && stripOpIds(enDisco) !== stripOpIds(delLen)) {
      const r = deshacerSobreLoActual({ antes, delLen, actual: stripOpIds(enDisco) });
      if (!r.ok) {
        return {
          response: {
            ok: false,
            error:
              r.motivo === "se_solapan"
                ? `After your last change («${delLenV.label}») the page was edited by hand, and that edit touches the same thing as yours: undoing would also take away the user's. DON'T undo it on your own: ask them with ask_user_question whether they want to undo their edit too or leave it as it is.`
                : `your last change («${delLenV.label}») didn't move anything on the page: there is nothing of yours to undo.`,
          },
        };
      }
      const guardado = await guardarFichero(session, deps, row.data, ruta, r.html, {
        crea: false,
        etiqueta: `Agente: deshacer «${delLenV.label}»`,
      });
      if (!guardado.ok) return { response: { ok: false, error: guardado.error } };
      return {
        response: {
          ok: true,
          file: rutaRelativa(ruta),
          reverted_to: antesV.label,
          kept: "what the user edited by hand after your change is still on the page",
        },
        updatedHtml: guardado.html,
        page,
        versionPrevia: guardado.versionPrevia,
        action: { tool: "undo_last_change", ok: true, summary: antesV.label },
      };
    }
  }

  // Sin edición del dueño encima: se vuelve al «antes» de la última escritura
  // de Len. Sin ninguna escritura de Len en esta página, a la versión anterior
  // a la última, como siempre: la primera es el estado de AHORA.
  const destino = antesV ?? versiones[1];
  if (!destino) {
    return {
      response: {
        ok: false,
        error:
          versiones.length === 0
            ? `${rutaRelativa(ruta)} doesn't have any save point yet, so there is nothing to go back to.`
            : `${rutaRelativa(ruta)} has only one save point —the current state—, so there is no earlier change to undo. Tell the user there is nothing to revert.`,
      },
    };
  }

  // Se restaura EN CRUDO —sin pasar por el saneador, que podría tocar un
  // documento viejo—, pero si lo que se deshace es de Len, la restauración queda
  // como escritura SUYA: si no, el turno siguiente leería la diferencia como
  // una edición a mano del dueño (`cambios-del-dueno.ts`).
  const restaurado = await deps.restoreVersion(
    session.projectId,
    session.userId,
    destino.id,
    ...(delLenV && antesV ? [{ source: "chat" as const, label: `Agente: deshacer «${delLenV.label}»` }] : []),
  );
  if (!restaurado) {
    return { response: { ok: false, error: "that save point couldn't be restored" } };
  }

  return {
    response: { ok: true, file: rutaRelativa(ruta), reverted_to: destino.label },
    updatedHtml: restaurado.html,
    page,
    // Restaurar archiva el estado previo, así que este turno TAMBIÉN se
    // puede deshacer: sin esta línea el botón desaparecía justo aquí.
    versionPrevia: restaurado.versionPrevia,
    action: { tool: "undo_last_change", ok: true, summary: destino.label },
  };
}

export async function runAgentTool(
  session: AgentSession,
  deps: AgentDeps,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  // ¿Escribió esta herramienta en la base? Se cuenta AQUÍ, envolviendo el único
  // camino de escritura, y no se le pide a cada herramienta que se acuerde de
  // declararlo. `persistPage` también escribe por este mismo `saveProjectData`,
  // así que el conteo cubre las que tocan el documento y las que sólo tocan
  // ajustes, hoy y las que vengan.
  let escrituras = 0;
  const vigilado: AgentDeps = {
    ...deps,
    async saveProjectData(projectId, userId, aplicar) {
      escrituras += 1;
      await deps.saveProjectData(projectId, userId, aplicar);
    },
  };
  const marcar = (out: ToolOutcome): ToolOutcome =>
    escrituras > 0 || out.updatedHtml ? { ...out, mutoDurable: true } : out;
  let out: ToolOutcome;
  try {
    out = marcar(await ejecutarHerramienta(session, vigilado, name, args));
  } catch (err) {
    // Aunque REVIENTE: si ya había escrito, la mutación es durable igual y el
    // turno no puede cerrarse como si no hubiera pasado nada.
    out = marcar({ response: { ok: false, error: String(err) } });
  }
  return contarConflictos(session, out, escrituras);
}

/** H12-a · lleva la cuenta de conflictos seguidos y, desde el segundo,
 *  cambia el consejo del error. Aquí y no en cada herramienta por lo mismo que
 *  `escrituras`: el conflicto llega por `persistPage` en unas y lanzado en
 *  otras, y ambos caminos pasan por este sitio. Ver `conflictoRepetido`. */
function contarConflictos(session: AgentSession, out: ToolOutcome, escrituras: number): ToolOutcome {
  const error = out.response.ok === false ? String(out.response.error ?? "") : "";
  if (error.includes(CONFLICTO_AL_GUARDAR)) {
    const veces = (session.conflictosAlGuardar ?? 0) + 1;
    session.conflictosAlGuardar = veces;
    // N41: al dueño, que la página cambió mientras se guardaba — sin la causa,
    // que tampoco se sabe (ver `conflictoRepetido`).
    const conMotivo: ToolOutcome = { ...out, ownerReason: { code: "page_changed" } };
    if (veces < 2) return conMotivo;
    const repetido = conflictoRepetido(veces);
    return {
      ...conMotivo,
      response: {
        ...out.response,
        error: repetido,
        // Las herramientas de ficheros le hablan al modelo por `tool_result`,
        // no por `error`: si sólo se corrigiera éste, el modelo seguiría leyendo
        // «vuelve a intentarlo».
        ...(typeof out.response[CLAVE_TOOL_RESULT] === "string"
          ? { [CLAVE_TOOL_RESULT]: `<tool_use_error>${repetido}</tool_use_error>` }
          : {}),
      },
      guardarSinSalida: true,
    };
  }
  if (escrituras > 0 && out.response.ok !== false) session.conflictosAlGuardar = 0;
  return out;
}

async function ejecutarHerramienta(
  session: AgentSession,
  deps: AgentDeps,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  // A turn Len's message woke runs with no person in it: what needs the person's own words is refused here, at execution,
  // and stays declared (lib/assistants/messages/woken.ts).
  if (session.assistant?.woken && needsOwnersWords(name)) return wokenRefusal();
  // And Len's turn an agent's message woke, with none of its owner's words in what it claimed (final review, I2).
  if (session.wokenByAgent && lenNeedsOwnersWords(name)) return lenWokenRefusal();
  // Paso 2b: a turn woken by another chat session without owner words refuses publish, ask_len, scheduling, and connected MCP tools.
  if (session.wokenByPeer && (name === "publish" || needsOwnersWords(name))) {
    return { response: { ok: false, error: "needs_owner", tool_result: PEER_WOKEN_REFUSAL } };
  }
  if (ARTIFACT_TOOLS.some(tool=>tool===name)) {
    return deps.artifactAgent ? deps.artifactAgent.execute(name, args, { alive: deps.stillWorking, signal: deps.turnSignal }) : { response: { ok: false, error: "feature_disabled" } };
  }
  if (name === NOMBRE_BASH) return await toolBash(session, deps, args);
  // A connector's resource tool (DeepSeek's dsh-mcp-resources, spec local 2026-11-06-conectores-mcp §5.5).
  if (name === "list_mcp_resources" || name === "list_mcp_resource_templates" || name === "read_mcp_resource") {
    return deps.connectors
      ? await deps.connectors.resource(name, args)
      : { response: { isError: true, content: [{ type: "text", text: "You have no MCP servers in this turn." }] } };
  }
  if (name === "suggest_connectors") {
    return deps.connectors?.routes.has(name)
      ? await deps.connectors.call(name, args)
      : { response: { isError: true, content: [{ type: "text", text: "suggest_connectors isn't available in this turn." }] } };
  }
  // A connector's tool, or an installed tool's operation (phase 4): MCP's result, or an error result saying why not.
  if (name.startsWith("mcp__")) {
    if (deps.connectors?.routes.has(name)) return await deps.connectors.call(name, args);
    return deps.toolOperations
      ? await deps.toolOperations.call(name, args)
      : { response: { isError: true, content: [{ type: "text", text: "This operation isn't available in this turn." }] } };
  }
  if (esHerramientaDeFicheros(name)) {
    const out = await {
      Read: toolRead,
      Edit: toolEdit,
      MultiEdit: toolMultiEdit,
      Write: toolWrite,
      Grep: toolGrep,
      Glob: toolGlob,
    }[name](session, deps, args);
    return out;
  }
  {
    switch (name) {
      case "propose_action": {
        if (!deps.toolCards) return { response: { ok: false, error: "propose_action is not available here." } };
        const { proposeToolCard } = await import("@/lib/tools/cards/propose");
        return await proposeToolCard(session, args, deps.toolCards);
      }
      case "toggle_module":
        return await toolActivarModulo(session, deps, args);
      case "find_photo":
        return await toolElegirFoto(session, deps, args);
      case "view_page":
        return await toolMirarPagina(session, deps, args);
      case "use_page":
        return await toolUsarPagina(session, deps, args);
      case "edit_image":
        return await toolEditarImagen(session, deps, args);
      case "publish":
        return await toolPublicar(session, deps, args);
      case CONVERTIR_EN_APP:
        return await toolConvertirEnApp(session, deps, args);
      // La lista de progreso del usuario: el `todo_write` de DeepSeek.
      case TODO_WRITE:
        return toolTodoWrite(args);
      case READ_ME:
        return toolReadMe(args);
      case SKILL_TOOL:
        return toolSkill(session, args, deps);
      case PRESENT_TOOL:
        // LEN MINI: a turn still on the interpreted terminal (`deferred-box.ts`) opens the box now, as its `ls`
        // would have opened it before: what present delivers lives there.
        if (session.boxDeferred) await terminalWithTheBox(session, deps);
        return await toolPresent(session, deps, args);
      case SHOW_WIDGET:
        return toolShowWidget(args);
      case READ_WIDGET_CONTEXT:
        return toolReadWidgetContext(args, session.visualStates?.() ?? []);
      // The person's own assistant passes what builds to Len (lib/assistants/ask-len.ts); for Len it isn't there.
      case ASK_LEN:
        return await runAskLen(session, args);
      // Len and the person's agents write to each other (lib/assistants/messages/tool.ts): one function, two names by
      // direction — never `send_message`, which is Len's subagent tool (below).
      case MESSAGE_LEN:
      case MESSAGE_AGENT:
        return await runSendMessage(session, args);
      // Cross-session sibling chat messaging (Paso 2b, spec local 2026-12-09-paso-2b-chats-entre-sesiones).
      case LIST_CHATS:
        return await runListChats(session, args);
      case MESSAGE_CHAT:
        return await runMessageChat(session, args);
      case START_CHAT:
        return await runStartChat(session, args);
      // Len's artifacts (lib/len-artifacts/tools.ts): he publishes a folder of the project as a tab of the canvas, and reads
      // and writes the small database it keeps; his agents inherit both. What a turn can't do is refused when they run.
      case PUBLISH_ARTIFACT:
        return await runPublishArtifact(session, args);
      case ARTIFACT_DATA:
        return await runArtifactData(session, args);
      // Len's card to create the person's own assistant (lib/assistants/create-tool.ts).
      case CREATE_ASSISTANT:
        return await runCreateAssistant(session, args);
      // The workspace's themes (lib/agent/theme-tools.ts): Claude Code's /custom-theme, for whoever speaks.
      case SET_THEME:
        return await runSetTheme(session, args);
      // The review card of the person's own skills (lib/agent/skills/propose-tool.ts): render-only.
      case PROPOSE_SKILLS: {
        const store = deps.skillStore;
        if (!store) return await runProposeSkills(session, args);
        const { saveSkillProposals } = await import("@/lib/agent/skills/proposal-store");
        return await runProposeSkills(session, args, { listPersonal: (personId) => store.list("personal", personId), saveProposals: saveSkillProposals });
      }
      // Edge A/B testing: isolated Variant B draft on branch `ab/<id>` (Plan 3).
      case CREATE_AB_VARIANT:
        return await runCreateAbVariant(session, args, deps);
      case ASK_USER_QUESTION:
        return await toolAskUserQuestion(session, deps, args);
      // Edge Functions (fase 2): la tarjeta segura, por el canal de la pregunta.
      case REQUEST_SECRETS:
        return await toolRequestSecrets(session, deps, args);
      // Project email: the domain's card (the same channel) and the form's reply.
      case CONNECT_EMAIL_DOMAIN:
        return await toolConnectEmailDomain(session, deps);
      case SET_FORM_AUTO_REPLY:
        return await toolSetFormAutoReply(session, deps, args);
      // Shopify: the user's store by its domain (no card).
      case CONNECT_SHOPIFY_STORE:
        return await toolConnectShopifyStore(session, args, deps);
      // Pieza 7: el modo plan, como DeepSeek (la salida) y Claude Code (la entrada).
      case ENTER_PLAN_MODE:
        return await toolEnterPlanMode(session, deps, args);
      case EXIT_PLAN_MODE:
        return await toolExitPlanMode(session, deps, args);
      // Pieza 8: el encargo, como DeepSeek.
      case GET_GOAL:
        return await toolGetGoal(session, deps, args);
      case CREATE_GOAL:
        return await toolCreateGoal(session, deps, args);
      case UPDATE_GOAL:
        return await toolUpdateGoal(session, deps, args);
      // Len's subagents, as DeepSeek's `subagent`.
      case SUBAGENT_TOOL:
        return await toolSubagent(session, deps, args);
      case SUBAGENT_FORK_TOOL:
        return await toolSubagentFork(session, deps, args);
      case SEND_MESSAGE_TOOL:
        return await toolSendMessage(session, deps, args);
      case INTERRUPT_AGENT_TOOL:
        return await toolInterruptAgent(session, deps, args);
      case LIST_AGENTS_TOOL:
        return await toolListAgents(session, deps, args);
      // Scheduled tasks, as DeepSeek.
      case SCHEDULE_CREATE:
        return await toolScheduleCreate(session, deps, args);
      case SCHEDULE_LIST:
        return await toolScheduleList(session, deps, args);
      case SCHEDULE_DELETE:
        return await toolScheduleDelete(session, deps, args);
      case SCHEDULE_UPDATE:
        return await toolScheduleUpdate(session, deps, args);
      // Pieza 5: buscar en las charlas pasadas, como DeepSeek.
      case SESSION_SEARCH:
        return await toolSessionSearch(session, deps, args);
      case SESSION_EVENT_SEARCH:
        return await toolSessionEventSearch(session, deps, args);
      case SESSION_EVENT_READ:
        return await toolSessionEventRead(session, deps, args);
      case NOMBRE_WEB_SEARCH:
        return await toolWebSearch(session, deps, args);
      case NOMBRE_WEB_FETCH:
        return await toolWebFetch(session, deps, args);
      case IMAGE_SEARCH:
        return await toolImageSearch(session, deps, args);
      case SEARCH_PLACES:
        return await toolSearchPlaces(session, deps, args);
      case "undo_last_change":
        return await toolRevertirUltimoCambio(session, deps, args);
      case "get_visits":
        return await toolVerVisitas(session, deps, args);
      case "list_form_submissions":
        return await toolVerFormularios(session, deps, args);
      case "list_messages":
        return await toolVerMensajes(session, deps, args);
      case "draft_reply":
        return await toolPrepararRespuesta(session, deps, args);
      default:
        return { response: { ok: false, error: "unknown tool" } };
    }
  }
}
