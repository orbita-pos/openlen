import type { CreativeDirection } from "@/lib/generation/creative-contracts";
import type { AssetManifest, AssetResolutionTrace } from "@/lib/generation/asset-contracts";
import type { SectionCompositionManifest } from "@/lib/generation/section-composition-contracts";
import type { VisualQualityScores, VisualRepairIssueCode } from "@/lib/generation/visual-repair-contracts";

// The shape of a project's `data` JSONB column.
//
// A project's `data` holds the page as a self-contained HTML string. There
// is no orchestrator envelope: generation is free-form HTML.

/** Per-<form> configuration set in the inspector's Form section (Phase 2).
 *  Stored outside the HTML — the notify email must never ship to the
 *  published page source. */
export interface FormConfig {
  /** Address that gets the lead email. Empty/absent → the account email. */
  notifyEmail?: string;
  /** Message shown after a successful submit. Empty/absent → the default. */
  successMessage?: string;
  /** URL to send the visitor to after submit, instead of the message. */
  redirectUrl?: string;
  /** Project email (spec local 2026-10-22-email-integration, 6.5): the reply to whoever filled the
   *  form, from the project's domain. `{{field}}` takes that field's value. */
  autoReply?: { subject: string; body: string };
}

/** Site assistant — the visitor-facing AI chat on the published page. The
 *  brain (`facts`) never ships in the page source; the widget calls
 *  /api/assistant/[sub] which reads it server-side. */
export interface AssistantSettings {
  /** Master switch. Absent/false → no widget injected, endpoint refuses. */
  enabled?: boolean;
  /** Owner-written business facts (hours, prices, shipping, policies, FAQ)
   *  that the page itself doesn't spell out. */
  facts?: string;
  /** Optional tone steer ("cálido", "formal", …). Absent → default. */
  tone?: string;
}

/** Private chat module — a closed per-space @username messenger. Only the per-site switches live here; chat users/messages live in the chat* tables. */
export interface ChatSettings {
  /** Master switch. Absent/false → chat widget not baked + API routes refuse. */
  enabled?: boolean;
  /** true (default) → any visitor can register a chat username.
   *  false → owner must invite (future). */
  selfServeJoin?: boolean;
  /** Where the widget mounts on the published page. Default "both". */
  mount?: "fab" | "section" | "both";
  /** How non-members identify. "guest" (default) = name + optional email, no password
   *  (= lead capture). "account" = @username + password. Members are auto-identified
   *  regardless (the member bridge). */
  identityMode?: "guest" | "account";
  /** Greeting bubble shown at the top of the "message the business" thread. */
  welcome?: string;
  /** FAQ chips answered client-side on tap (never hits the inbox). */
  quickReplies?: { q: string; a: string }[];
  /** Widget appearance. Default "light". The brand accent is unchanged either way. */
  theme?: "light" | "dark";
}





// ⚰️ AQUÍ VIVÍA `CollectionsSettings` — el interruptor por sitio del módulo
// Colecciones, más su tema y su hoja de origen. Sale el 2026-08-29 con el
// resto del módulo: no queda tabla, ni store, ni horneado, ni panel.
//
// Lo que valía la pena de aquello —que un catálogo fuera contenido indexable
// y no un `fetch`— lo hizo después `horneaLectura` sobre un almacén declarado
// en la propia página, retirado a su vez el 2026-10-04.

/** Project-level settings that aren't part of the HTML document. */
export interface ProjectSettings {
  /** Per-form config, keyed by the form's index — its position among all
   *  <form> elements in document order, so the workspace inspector and the
   *  publish-time wiring agree on which form is which. */
  forms?: Record<string, FormConfig>;
  /** Opt-out for the per-page analytics snippet injected at publish time
   *  (lib/analytics/snippet.ts). Default behaviour is enabled — a true value
   *  here causes publishToDir to skip the inject, leaving the published HTML
   *  with no tracker. The Insights tab still works for whatever rows were
   *  captured before the toggle flipped. */
  analyticsDisabled?: boolean;
  /** Speak Every Language: locale codes the page is also published in
   *  (/<code>/index.html variants, translated at publish time). Validated
   *  against PUBLISH_LOCALES; the page's own language is skipped. */
  languages?: string[];
  // MOTION, MÚSICA Y 3D SE RETIRARON el 2026-08-26. Los tres eran horneados
  // nuestros que suplían el JavaScript prohibido: una coreografía de scroll, un
  // reproductor flotante y una escena WebGL con su runtime diferido. Ahora el
  // modelo escribe la animación, el reproductor y el canvas dentro del
  // documento — y a diferencia de un preset, puede hacer EL que la página pide.
  /** Site assistant: visitor-facing AI chat. Absent = off. */
  assistant?: AssistantSettings;
  /** Private chat module: per-project visitor chat. Absent = off. */
  chat?: ChatSettings;
  // ⚰️ Aquí vivía `liveData` (con su `sheetUrl`), la hoja de datos vivos.
  // Se retiró con la función en Len 2.1 (2026-09-30); en producción no la tenía
  // ningún proyecto. Una fila vieja que la lleve no rompe nada: nadie la lee.
  // ⚰️ Aquí vivía `marketing` (`register` + `match`), el ajuste de la sección de
  // posts para redes, quitada el 2026-10-08 para rehacerla. Una fila vieja que
  // lo lleve no rompe nada: nadie lo lee.
}

/** One additional page of a multi-page site. The home page stays at
 *  ProjectData.html; extra pages live under their URL slug ("menu" →
 *  <sub>.openlen.com/menu). Same HTML contract as the home document. */
export interface SitePage {
  /** Publish-ready static HTML for this page. */
  html: string;
  /** Display name in the site-pages panel. Absent → derived from the slug. */
  title?: string;
  /** Members-only: when the members module is enabled, this page publishes
   *  as a login stub and its real document is served only to a logged-in
   *  member (lib/members). Only subpages can carry this — home never gates. */
  membersOnly?: boolean;
}

/** Shareable draft-preview link. Present once the owner enables "Share a
 *  preview" in the workspace; `token` gates the public GET /p/<id>?t=… handler
 *  that serves the CURRENT draft HTML to anyone holding it — no login, before
 *  the page is ever published to a subdomain. Deleting this revokes every
 *  outstanding link. Never baked into published HTML (it's config, like
 *  settings). */
export interface PreviewSettings {
  token: string;
  /** ISO timestamp; the link 404s once passed. Absent = never expires. */
  expiresAt?: string;
  /** HMAC of the viewer passcode (lib/projects/preview.hashPasscode) — never
   *  the plaintext. Absent = no passcode (anyone with the link gets in). */
  passcodeHash?: string;
}

export interface VisualRepairProjectMetadata {
  schemaVersion: "visual-repair-metadata/1.0";
  accepted: true;
  promptVersion: string;
  criticVersion: "visual-quality-verdict/2.0" | "visual-quality-verdict/2.1";
  compilerVersion: "creative-direction/1.0";
  issueCodesBefore: VisualRepairIssueCode[];
  issueCodesAfter: VisualRepairIssueCode[];
  scoresBefore: VisualQualityScores;
  scoresAfter: VisualQualityScores;
  outputHashBefore: string;
  outputHashAfter: string;
}

export type VisualEngineAssetMetadata =
  | { assetManifest: AssetManifest; assetTrace: AssetResolutionTrace }
  | { assetManifest?: never; assetTrace?: never };

export type VisualEngineProjectMetadata =
  | ({
      schemaVersion: "visual-engine-project/1.0";
      route: "template_skeleton";
      templateId: string;
      creativeDirection: CreativeDirection;
      promptVersion: string;
      policyVersion: string;
      contractVersion: "creative-direction/1.0";
      structuralFingerprintBefore: string;
      structuralFingerprintAfter: string;
      repair?: VisualRepairProjectMetadata;
    } & VisualEngineAssetMetadata)
  | ({
      schemaVersion: "visual-engine-project/1.0";
      route: "section_composition";
      templateId: null;
      creativeDirection: CreativeDirection;
      promptVersion: string;
      policyVersion: string;
      contractVersion: "creative-direction/1.0";
      compositionManifest: SectionCompositionManifest;
      repair?: VisualRepairProjectMetadata;
    } & VisualEngineAssetMetadata);

import type { PruebaGuardada } from "@/lib/agent/pruebas-de-la-pagina";
import type { OwnerReason } from "@/lib/agent/owner-reason";
import type { GameOfProject } from "@/lib/games/types";
import type { SpaceOfProject } from "@/lib/space/types";
import type { ToolOfProject } from "@/lib/tools/types";

/**
 * UNA APP WEB (spec local docs/superpowers/specs/2026-10-07-apps-design.md):
 * el proyecto es código —React en `/src`— y no una página. `html` es el
 * cascarón (`<div id="root">`) y lo que se ve lo pinta la entrada.
 */
export interface AppDeProyecto {
  /** El catálogo de dependencias, FIJADO al nacer (`lib/apps/dependencias.ts`):
   *  subirlo a todas las apps a la vez rompería las que ya existen. */
  catalogo: string;
  /** El módulo que monta la app: `/src/main.tsx` (las de antes del 10/10, `/src/main.jsx`). */
  entrada: string;
}

/**
 * CARRIL 3 — MULTI-LENGUAJE / BUILD EN CAJA E2B (Bloque 2, spec local
 * docs/superpowers/specs/2026-12-11-multilenguaje-y-build-e2b-design.md):
 * el proyecto se compila con sus propias herramientas en la caja E2B y publica
 * la salida estática de `outDir` (p. ej. "/dist") como raíz del sitio.
 * Mutuamente excluyente con `data.app` (Carril 2, `crates/bundler`).
 */
export interface BuildOfProject {
  /** Carpeta de salida estática dentro del proyecto (p. ej. "/dist", "/build", "/out"),
   *  o `""` cuando es un proyecto sin salida web (CLI, librería, script, servidor para exportar). */
  outDir: string;
  /** Comando de build que produce `outDir` en la caja (p. ej. "npm run build", "wasm-pack build ..."). */
  command?: string;
  /** Etiqueta informativa ("svelte" | "vue" | "astro" | "solid" | "preact" | "rust-wasm" | "python" | "rust" | "go" | "custom"). */
  stack?: string;
}

export interface ProjectData {
  /** Publish-ready static HTML — the source of truth for the project. */
  html: string;
  /** Presente = el proyecto es una APP WEB, no una página. Ausente en todo lo
   *  anterior al 2026-10-07. */
  app?: AppDeProyecto;
  /** Presente = el proyecto usa Carril 3 (build propio en E2B o proyecto de código).
   *  Mutuamente excluyente con `app`. */
  build?: BuildOfProject;
  /** Present = the project was born as a TOOL (spec local 2026-11-04-herramientas-hechas-por-len, §4.1): an app
   *  that installs into its owner's OpenLen instead of being published. */
  tool?: ToolOfProject;
  /** Present = the project was born as a THEME for the person's workspace (spec local 2026-11-27-temas-del-workspace,
   *  §4.1): a project with no app that installs a scene, glass and palette instead of being published. */
  theme?: { bornAt: string };
  /** Present = the project is a GAME (spec local 2026-11-05-modo-juego-design, §8.1): an app whose turns carry
   *  Len's game posture. */
  game?: GameOfProject;
  /** Present = the person's SPACE (spec local 2026-11-19-agentes-para-todos, §6.2): the hidden home of their agents,
   *  never listed, published, converted, shared or attended by visitors (`lib/space/`). */
  space?: SpaceOfProject;
  /** Non-HTML project settings (form config, …). Absent on older rows. */
  settings?: ProjectSettings;
  /** Multi-page: extra pages keyed by slug. Absent/empty = classic
   *  single-page project (every pre-existing row). Home is `html` above. */
  pages?: Record<string, SitePage>;
  /** Shareable draft-preview link. Absent = no preview link issued. */
  preview?: PreviewSettings;
  /** Versioned Visual Engine memory. Present only for accepted skeleton routes. */
  generation?: { visualEngine?: VisualEngineProjectMetadata };
  /** What the page lost on the way in. Machine codes only — the user-facing
   *  sentence is built in the surface, from i18n, never stored. Absent = the
   *  page came through whole, which is the overwhelmingly common case.
   *  Lives here (a JSON column) rather than a new column so it needs no
   *  migration, and on the ROW rather than in the create response because
   *  every creation client navigates away and destructures the response down
   *  to `projectId` — the row is what survives a reload and a shared link. */
  degradations?: Degradation[];
  /** Set once the user closes the notice. A warning that reappears forever is
   *  noise, and noise is how we arrive back at silence through another door. */
  degradationsDismissed?: boolean;
  // ⚰️ `almacenes`: los que la página declaraba con `data-ol-stores`, copiados
  // al publicar. Retirados el 2026-10-04 (proyectos viejos pueden llevar el campo;
  // ya no lo lee nadie).
  /** LAS PROMESAS QUE ESTA PÁGINA YA CUMPLIÓ UNA VEZ, para que un turno
   *  posterior no pueda romperlas en silencio.
   *
   *  Hoy la promesa del modelo vive en la sesión y se muere con el turno, así
   *  que nadie detecta una regresión de comportamiento: el turno 3 construye el
   *  carrito y el turno 9 se lo lleva por delante reescribiendo el runtime.
   *  Aquí sobreviven, y los ojos las vuelven a correr en cada turno.
   *
   *  Sólo entra la que NACIÓ EN VERDE —corrió y pasó en su turno—, y muere
   *  cuando muere su selector. El porqué de las dos reglas, con la medición que
   *  las decidió, está en `lib/agent/pruebas-de-la-pagina.ts`.
   *
   *  Ausente = ninguna aún, que es el caso de todas las páginas anteriores al
   *  2026-09-18. */
  pruebas?: PruebaGuardada[];
}

/** One thing lost during ingestion. `count` is for diagnosis; `code` is what
 *  the surface translates. A code with no user-facing phrasing is not
 *  recorded — if we cannot say what broke in the user's language, we are not
 *  ready to tell them anything. */
export interface Degradation {
  surface: "from-html" | "from-template" | "generate" | "publish";
  stage: "transform" | "sanitize" | "behaviors" | "publish";
  code: DegradationCode;
  count: number;
  /** Lo que se rompió, EN CONCRETO — la frase que el sistema ya sabía y que
   *  hasta ahora se tiraba al guardar.
   *
   *  El diagnóstico existía completo (el atributo, la fórmula literal, qué
   *  nombre falta y qué hacer), se usaba para reparar y reintentar, y al
   *  llegar al usuario se reducía a un código y un número. "Algunos controles
   *  quedaron mal conectados" no le dice a nadie qué tocar.
   *
   *  Va acotado a propósito: son texto de máquina en la fila del proyecto, no
   *  un registro. Tres frases bastan para saber qué pedirle al asistente. */
  detail?: string[];
}

export type DegradationCode =
  | "scripts"
  | "embeds"
  | "unsafe_links"
  | "dynamic_content"
  | "broken_controls"
  /** El clon de una plantilla perdió los `on*`. Es su PROPIA degradación y no
   *  `scripts`: en `from-template` los bloques `<script>` SÍ volvían
   *  (`conservarScripts`, retirado el 2026-10-04), así que la función estaba viva
   *  y lo único muerto era el cableado del botón. Decirle al usuario «se quitó tu JavaScript» sería
   *  falso y le mandaría a rehacer lo que ya tiene. Ya no nace desde el
   *  2026-10-04 (el clon no sanea); se queda por las filas que lo llevan. */
  | "handlers_lost"
  /* ⚰️ AQUÍ ESTABA `interactivity_lost` — «el JavaScript que el modelo escribió
   *  no llegó al release». Sus dos causas eran de la CÁPSULA: que dejara de
   *  cuadrar con el documento, o que se perdiera el sellado CSP. La cápsula
   *  murió (el JS del modelo vive hoy en `data.html`), y con ella el emisor.
   *
   *  Nunca se sustituyó. Quedaba el miembro de la unión y su frase en los diez
   *  idiomas, sin un solo `.ts` capaz de producir el código: comprobado por
   *  grep sobre todo el repo, UNA aparición y era esta declaración.
   *
   *  Eso es peor que código muerto — es una promesa. Cualquiera que leyera esta
   *  lista concluiría que al publicar avisamos si el JavaScript se cae por el
   *  camino, y no avisamos. Borrado el 2026-09-05, con la base ya limpia de
   *  filas que lo llevaran. Si algún día ese aviso hace falta, nace con su
   *  emisor: un código sin quien lo escriba no vigila nada. */
  /** Una edición cambió CUÁNTOS formularios tiene la página, y la config de
   *  cada formulario (a qué correo avisa, a dónde redirige) se resuelve por su
   *  POSICIÓN en el documento — `formConfigKey`. Insertar o quitar uno corre
   *  esa numeración, así que un ajuste que el usuario hizo para el formulario
   *  de contacto puede acabar aplicándose al de newsletter.
   *
   *  No se puede arreglar solo: emparejar formularios entre dos versiones del
   *  documento es adivinar, y adivinar mal manda los mensajes de alguien al
   *  sitio equivocado sin decirlo. Se AVISA, que es lo que la doctrina pide
   *  cuando la página no miente pero algo dejó de estar donde estaba. */
  | "form_routing_stale"
  /** El JavaScript guardado busca elementos que la edición quitó. No es que
   *  ese control deje de responder: `getElementById(...)` sobre lo que ya no
   *  está LANZA, y la excepción aborta el script entero — un elemento borrado
   *  puede apagar toda la interactividad de la página, con el error viviendo
   *  en la consola del visitante, que nadie mira.
   *
   *  Se AVISA en vez de reparar: reescribir el código del modelo sería
   *  inventar. Y el aviso llega también al modelo en el turno siguiente, que
   *  ahora sí puede arreglarlo — el runtime es direccionable por ops. */
  | "runtime_stale";

// One persisted Chat-tab turn. The Chat panel's live turn type carries HTML
// snapshots for in-session Undo; this is the transcript-only form written to
// `projects.chatHistory` so a page reload — or a sidebar tab switch, which
// unmounts the panel — restores the conversation instead of an empty
// composer. HTML revisions are NOT stored here — those live in
// `projectVersions`.
/** Pedido con `@Len` desde un hilo del código (lib/projects/hilos.ts). */
export interface ThreadOrigin {
  hiloId: string;
  ruta: string;
  linea: number;
}

/** A scheduled task's run (spec local 2026-10-29-tareas-programadas, §7.5). */
export interface ScheduledOrigin {
  kind: "scheduled";
  taskId: string;
  title: string;
  /** The occurrence it ran for, UTC ISO. */
  occurrenceAt: string;
}

/** A Len Watch turn (spec local 2026-10-30-len-watch, §5.4): the published site stopped loading. */
export interface LenWatchOrigin {
  kind: "len_watch";
  incidentId: string;
  /** Len fixed it in a worktree, not in the draft (spec local 2026-10-30-len-watch, §5.5): this row has nothing of
   *  the draft to undo. */
  worktree?: true;
}

/** The turn that wakes Len with its subagents' notices (spec local 2026-11-01-subagentes-de-len, §4.6). */
export interface SubagentOrigin {
  kind: "subagents";
  /** The runs whose notices it carries. */
  ids: string[];
}

/** «Hazlo» on an event task's card (spec local 2026-11-03-len-que-avisa, §7.7): its proposed action, approved. */
export interface EventTaskOrigin {
  kind: "event_task";
  taskId: string;
  cardId: string;
  title: string;
}

/** «Crear» on a tool card (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): the host turn in the person's tool
 *  project that launches the Creator; nobody typed it and no model answers it. */
export interface ToolCreationOrigin {
  kind: "tool_creation";
  cardId: string;
  title: string;
}

/** «Lucía, dile a Len…» (spec local 2026-11-06-asistente-propio, §4.2): the owner's request, passed on by their
 *  own assistant with `ask_len`. */
export interface AssistantRequestOrigin {
  kind: "assistant";
  assistantId: string;
  assistantName: string;
  /** Not a request for work but a MESSAGE of the agent's to Len (spec local 2026-11-21-len-y-el-agente-conversan): the
   *  row says «De <agent>» as a message, not as «Lucía, dile a Len…». */
  message?: true;
  /** With `message`: one of the messages the turn claimed carries the owner's own words, passed on verbatim. Without it,
   *  the turn has no owner in it and refuses what needs their words (lib/assistants/messages/woken.ts). */
  withOwnerWords?: true;
  /** `ask_len` passed on what the owner TYPED to their own assistant in this turn: the owner asked, through their
   *  assistant, so Len's turn is attended (`set_theme` works). Never on a request from her scheduled task, a message,
   *  or a visitors' card («Que Len lo haga»): nobody asked just now. */
  ownerAsked?: true;
}

/** A message from Len to one of the person's agents (spec local 2026-11-21-len-y-el-agente-conversan): the agent's turn
 *  it woke, in the agent's own conversation. `projectId` is the project they talk about. */
export interface LenMessageOrigin {
  kind: "len-message";
  projectId: string;
  projectTitle: string;
}

/** A message from another chat session (spec local 2026-12-09-paso-2b-chats-entre-sesiones, Paso 2b): the turn it woke
 *  in the receiving chat. `fromChatId` and `fromTitle` name the sender chat; `fromProjectTitle` is set when cross-project. */
export interface ChatPeerOrigin {
  kind: "chat-peer";
  fromChatId: string;
  fromTitle: string;
  fromProjectId: string;
  fromProjectTitle?: string;
  /** True when at least one claimed message carried the user's own words from the sender chat. */
  withOwnerWords?: true;
  /** Not another chat's own message: the assignment a chat was opened with, or what the chats this one opened did
   *  (spec local 2026-12-24-chats-hijos). */
  kindOfMessage?: "brief" | "report";
  /** The hop chain carried by the waking message(s), propagated if this turn replies or forwards. */
  hopChain?: readonly string[];
}

/** The person wrote it to their own assistant on Telegram (lib/telegram): their own words, from another place. */
export interface TelegramOrigin {
  kind: "telegram";
}

/** Where a turn the person did not type in the chat came from. A thread's has no `kind`: rows before tasks. */
export type TurnOrigin =
  | ThreadOrigin
  | ScheduledOrigin
  | LenWatchOrigin
  | SubagentOrigin
  | EventTaskOrigin
  | ToolCreationOrigin
  | AssistantRequestOrigin
  | LenMessageOrigin
  | ChatPeerOrigin
  | TelegramOrigin;

export function isTelegramOrigin(o: TurnOrigin): o is TelegramOrigin {
  return (o as { kind?: string }).kind === "telegram";
}

export function isAssistantRequestOrigin(o: TurnOrigin): o is AssistantRequestOrigin {
  return (o as { kind?: string }).kind === "assistant";
}

export function isLenMessageOrigin(o: TurnOrigin): o is LenMessageOrigin {
  return (o as { kind?: string }).kind === "len-message";
}

export function isChatPeerOrigin(o: TurnOrigin): o is ChatPeerOrigin {
  return (o as { kind?: string }).kind === "chat-peer";
}

/** A cross-session peer message delivered into an existing turn (mid-turn steer or ride-along), rehydrated on reload
 *  from `chatPeerMessages` by `readByRow` (Paso 2b). */
export interface StoredPeerMessage {
  readonly fromChatId: string;
  readonly fromTitle: string;
  readonly fromProjectId?: string;
  readonly fromProjectTitle?: string;
  readonly summary?: string;
  /** `app`: only on the desktop, never in the database. */
  readonly kind?: "brief" | "report" | "app";
  readonly text: string;
}

export function isToolCreationOrigin(o: TurnOrigin): o is ToolCreationOrigin {
  return "kind" in o && o.kind === "tool_creation";
}

export function isEventTaskOrigin(o: TurnOrigin): o is EventTaskOrigin {
  return "kind" in o && o.kind === "event_task";
}

export function isSubagentOrigin(o: TurnOrigin): o is SubagentOrigin {
  return (o as { kind?: string }).kind === "subagents";
}

export function isScheduledOrigin(o: TurnOrigin): o is ScheduledOrigin {
  return "kind" in o && o.kind === "scheduled";
}

export function isLenWatchOrigin(o: TurnOrigin): o is LenWatchOrigin {
  return "kind" in o && o.kind === "len_watch";
}

export interface StoredChatTurn {
  id: string;
  userText: string;
  /** Pedido con `@Len` desde un hilo del código (lib/projects/hilos.ts): el
   *  chat lo marca «desde el hilo · fichero:línea» y lo abre al pulsarlo. O una
   *  tarea programada: «⏰ Tarea programada · …». */
  origen?: TurnOrigin;
  /** Paso 2b: cross-session peer messages delivered mid-turn or as ride-along during this turn (rehydrated on reload). */
  peerMessages?: readonly StoredPeerMessage[];
  /** Quién lo pidió (su nombre, o su correo): el dueño o un miembro del
   *  proyecto. El chat pinta su inicial en la burbuja, no la de quien mira. */
  autor?: string;
  /** EL CHAT DEL EQUIPO: un mensaje entre personas, sin respuesta de Len. */
  tipo?: "persona";
  /** Quién escribió la fila (el dueño si la columna es NULL), para su color. */
  autorId?: string;
  /** A quién menciona. */
  menciones?: string[];
  /** El nombre de cada mencionado, también de quien ya no es del proyecto. */
  nombres?: Record<string, string>;
  /** Pieza 7: tras este turno la charla seguía en modo plan (lo que pliega el
   *  servidor; `getChatMessages` lo pone en el último turno cerrado). El chat
   *  enciende su ficha «Plan» si el último turno lo trae. */
  planMode?: true;
  /** Pieza 8: el encargo tras este turno (`GoalSnapshot` de `lib/agent/goal.ts`)
   *  con la activación del proceso. `getChatMessages` lo pone en el último turno
   *  cerrado; el sondeo de una fila, en esa fila. */
  goal?: {
    id: string;
    revision: number;
    objective: string;
    phase: "active" | "paused" | "blocked" | "complete";
    blockedReason?: { code: string; message: string };
    maxGoalRounds: number;
    roundsStarted: number;
    activation: "armed" | "disarmed";
  };
  /** Image the user attached to this turn — shown in the restored bubble.
   *  With two or more (Crear es Len), the FIRST one; all of them go in
   *  `attachedImages`. */
  attachedImage?: { url: string; alt?: string };
  /** Every photo of the turn, only when there are two or more. */
  attachedImages?: { url: string; alt?: string }[];
  /** Files attached to the turn (PDF, office, CSV, video, 3D model), as `lib/projects/chat-files.ts` keeps them. */
  attachedFiles?: { url: string; name: string; size: number; kind?: import("@/lib/projects/chat-files").AttachedFile["kind"] }[];
  assistantReasoning: string;
  /** Settled status only — a turn is persisted once it stops streaming. */
  status: "applied" | "error" | "reverted";
  errorText?: string;
  /** ms-epoch the turn was applied — drives the "Applied · 3h ago" label. */
  appliedAt?: number;
  /** Site page this turn edited. null/undefined = home (data.html); a slug =
   *  data.pages[slug].html. Pre-multipage rows are NULL → home. */
  page?: string | null;
  /** F2: agent-mode tool cards, final states only (a trailing `running` card
   *  persists as-is). Rehydrated on restore so a reload shows the same cards
   *  the live turn had. Absent = an ai-design turn or a pre-F2 row. Confirm
   *  cards (`AgentConfirm`) are intentionally NOT part of this — see the
   *  `persistTurn` comment in chat-panel.tsx for why. */
  actions?: Array<{
    tool: string;
    /** `warning` desde el 2026-09-04 — ver `agent-action-card.tsx`. Las filas
     *  anteriores sólo traen los tres viejos y siguen siendo válidas. */
    status: "running" | "done" | "warning" | "error";
    summary: string;
    /** A local agent's own name for the step (Len Desktop); the server never writes it. */
    label?: string;
    /** Cuántas ediciones aplicó esta llamada. */
    edits?: number;
    /** Lo que vio el crítico con visión. Se PERSISTE, y ésa es la mitad que
     *  importa: la versión anterior de esto vivía en el texto del turno «o al
     *  recargar la conversación desaparecería», y al sacarlo de ahí había que
     *  traerlo hasta aquí o se repetía la avería con otro disfraz. */
    observacion?: string;
    /** El porqué de una tarjeta ÁMBAR, escrito para el dueño (lo que midieron
     *  los ojos). Va aquí porque `actions` se persiste como JSON contra ESTA
     *  forma: un campo que no está declarado lo pierde el primero que construya
     *  la tarjeta a mano, y entonces se ve en vivo y desaparece al recargar. Ya
     *  pasó con `ops` y con `observacion`. ⚠️ Las filas ROJAS de antes del
     *  03/10 lo traen con el texto que leyó el modelo, y no se pinta (N41). */
    motivo?: string;
    /** N41 · por qué falló una tarjeta roja, para el dueño: un código que el
     *  chat traduce. Ver `lib/agent/owner-reason.ts`. */
    ownerReason?: OwnerReason;
    /** Cuántas páginas miraron los ojos y cuántas tocó el turno («1 de 2
     *  páginas»). Los dos juntos o ninguno — ver `AgentAction`. */
    paginasMiradas?: number;
    paginasTocadas?: number;
    /** Los valores que aplicó la llamada, para el historial. Ver
     *  `lib/agent/valores-de-tema.ts`. */
    valores?: string;
    /** La pregunta, literal, de una tarjeta de `preguntar` (plans/new-chat/).
     *  Sólo de pantalla: el historial del modelo no la copia. */
    pregunta?: string;
    /** Pieza 3 de Len 2.5: las preguntas de `ask_user_question` con sus
     *  opciones (forma de `lib/agent/ask-user-question.ts`). Sólo de pantalla. */
    preguntas?: Array<{
      id: string;
      question: string;
      header?: string;
      options?: Array<{ label: string; description?: string }>;
      multiSelect?: boolean;
      /** Pieza 7: la revisión del plan o el consentimiento (`QuestionIntent`);
       *  Edge Functions: los secretos que pide `request_secrets` (sólo nombres). */
      intent?:
        | { kind: "plan-review"; plan: string }
        | { kind: "plan-consent" }
        | { kind: "secrets"; secrets: Array<{ name: string; description: string; url?: string }> }
        // Project email: the domain's card (`connect_email_domain`).
        | { kind: "email-domain" };
    }>;
    /** Lo que contestó el dueño dentro del turno, en una línea. */
    respuesta?: string;
    /** El dueño descartó la pregunta («Pedir cambios»): se pinta «cancelada»,
     *  como el `ASK_CANCELLED` de DeepSeek. */
    dismissed?: true;
    /** La lista de progreso que escribió `todo_write` (spec local 2026-10-15).
     *  Sólo en tarjetas de `todo_write`; la última del turno es su lista. */
    todos?: ReadonlyArray<{ readonly content: string; readonly status: "pending" | "in_progress" | "completed" }>;
    /** El visual que dibujó `show_widget` (spec local 2026-10-16-len-inline-visuals).
     *  Sólo en sus tarjetas, y es su única copia: el código nunca se sanea ni
     *  llega a los ficheros del proyecto (lo protege el marco aislado). */
    widget?: { readonly title: string; readonly loadingMessages: readonly string[]; readonly code: string };
    /** En qué punto del texto de Len va ese visual: los caracteres que llevaba
     *  escritos cuando lo dibujó. Sin él (filas de antes), al final. */
    textOffset?: number;
    /** Lo que entregó `present` (spec local 2026-10-26-len-skills): la tarjeta es su único enlace. */
    delivered?: readonly { readonly name: string; readonly url: string; readonly size: number; readonly description?: string; readonly preview?: string }[];
    /** Mapa interactivo de lugares de `search_places` (spec local 2026-12-02). */
    placesMap?: import("@/lib/places/types").PlacesMapCardData;
    /** The pages `web_search` or `web_fetch` looked at. */
    sources?: readonly import("@/lib/agent/web/sources").WebSource[];
    /** El subagente que lanzó una llamada a `subagent` (spec local 2026-11-01-subagentes-de-len). */
    subagent?: { readonly id: string; readonly preset: string };
    /** Her `ask_len` (spec local 2026-11-16-movil-es-tu-asistente, §5.4): Len's row and project, for the phone's card. */
    lenRequest?: { readonly filaId: string; readonly projectId: string };
    /** Lo que vio Len: las URLs de las capturas del paso (`storeStepScreenshots`), las mismas que recibió el modelo. */
    screenshots?: readonly string[];
    /** `use_page record: true`: the visit's GIF with the clicks marked, for the owner only (never sent to the model). */
    recording?: string;
    /** QUÉ cambió, resuelto en el servidor mientras los `data-op-id` valían.
     *  Va aquí y no en el turno porque `actions` es la ÚNICA parte del turno
     *  que se guarda como JSON — `appendChatMessage` escribe columnas
     *  explícitas. Ver `lib/agent/ops-descritas.ts`. */
    ops?: Array<{
      tipo: "replace" | "insert_before" | "insert_after" | "delete" | "attrs" | "text";
      donde: "documento" | "estilos" | "cabecera" | "comportamiento";
      etiqueta: string;
      indice: number;
    }>;
  }>;
  /** F2: true when the turn changed no document (answer-only or
   *  settings-only agent turn) — the restored footer must suppress
   *  Applied/Undo exactly like the live turn does. Absent/false = a document
   *  changed (every pre-F2 row implicitly falls here). */
  noDocChange?: boolean;
  /** El turno se CORTÓ a medias (plazo, pestaña cerrada, proveedor caído)
   *  después de haber cambiado algo. Lo escribe el servidor
   *  (`corteDelTurno`); al recargar se avisa y el historial lo marca. */
  cortado?: boolean;
  /** El servidor guarda lo que cambió este turno y aún se puede deshacer
   *  entero (`turnosDeshacibles`): al recargar, el chat ofrece el Deshacer del
   *  servidor, como Claude Code ofrece restaurar el código al reanudar. */
  deshacible?: true;
  /** LEN 2.1 · el turno SIGUE TRABAJANDO en el servidor. La fila se crea al
   *  empezar (`status: en_curso`) y se va llenando, porque el turno ya no
   *  muere con el cliente; quien la lee puede volver a engancharse
   *  (`GET /api/agent/turno/<fila>`). Se lee con `status: "applied"`. */
  enCurso?: boolean;
  /** Lo que COBRÓ el turno, en centicréditos, y lo que tardó. Los apunta el
   *  servidor al cerrar la fila; el cierre del chat nuevo los enseña también al
   *  recargar (plans/new-chat/). Ausentes en filas anteriores. */
  centicredits?: number;
  durationMs?: number;
  /** A11 · en este turno se resumió la conversación: cuántos tokens había antes
   *  (la marca de compactación de la fila). Sólo para el chat, nunca al modelo. */
  compactedTokens?: number;
  /** A5 de Len 3.1 · por qué paró, si no terminó (un `AgentErrorCode`). Lo
   *  guarda el servidor; el aviso al recargar sale de aquí. */
  endReason?: import("@/lib/agent/loop").AgentErrorCode;
}
