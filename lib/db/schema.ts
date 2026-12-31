import { sql as sqlOp } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { AdapterAccountType } from "next-auth/adapters";
import type { ProjectData, TurnOrigin } from "@/lib/projects/types";
import type { PendingPair } from "@/lib/telegram/gate";
import type { TelegramFile } from "@/lib/telegram/inbound";
import type { AskLenNotice } from "@/lib/assistants/notices";
import type { BringState, IncidentStatus, Resolution, WatchReport } from "@/lib/len-watch/types";
import type { ChatPhoto } from "@/lib/projects/chat-photos";
import type { AttachedFile } from "@/lib/projects/chat-files";
import type { ScheduleRecord } from "@/lib/scheduled-tasks/deepseek/types";
import type { TranscripcionGuardada } from "@/lib/agent/transcripcion";
import type { CompactionMark } from "@/lib/agent/compaction/mark";
import type { Finding, ReviewStatus } from "@/lib/security-review/types";
import type { DnsRecord, EmailDomainStatus, EmailKind, EmailMessageStatus } from "@/lib/project-email/types";
import type { ArtifactDependency, ArtifactEvidence, ArtifactKind, ArtifactOutput, ArtifactSourceRef, ArtifactStatus, ArtifactVisibility, ArtifactJobStatus } from "@/lib/artifacts/types";

// ─────────────────────────────────────────────────────────────────────────────
// Drizzle schema for auth.
//
// Four tables come from the Auth.js Drizzle adapter contract — users,
// accounts (OAuth links), sessions, verification_tokens. We add one
// password_reset_tokens table for the forgot/reset flow (Auth.js doesn't
// handle password reset natively).
//
// users.passwordHash is nullable because OAuth-first signups don't have a
// password until they explicitly set one.
// ─────────────────────────────────────────────────────────────────────────────

export const users = pgTable("users", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: timestamp("emailVerified", { mode: "date" }),
  // Leads-inbox "seen" watermark — the inbox badge counts submissions newer
  // than this. Null = never opened the Formularios tab (everything counts).
  lastSeenLeadsAt: timestamp("lastSeenLeadsAt", { mode: "date" }),
  // Lo que el Agente sabe de ESTA PERSONA, no de un proyecto suyo.
  //
  // POR QUÉ EXISTE. `recordar_preferencia` guardaba en `projects.userBrief`, o
  // sea por proyecto — y MEDIDO el 2026-08-22, el usuario dice «una cosa
  // importante para TODAS mis páginas: nunca escribas Contáctanos», el modelo
  // la guarda y confirma «aplica a todas tus páginas de aquí en adelante»…
  // sobre una columna que el siguiente proyecto no lee jamás. Len ya prometía
  // memoria de usuario; sólo no la tenía.
  //
  // Texto plano, con la misma forma de viñetas que el brief: se lee entero en
  // cada turno de cada proyecto, así que va acotado (AGENT_MEMORY_MAX) y lo
  // escribe SÓLO `recordar_preferencia`.
  agentMemory: text("agentMemory"),
  /** La postura de esfuerzo que eligió el usuario para el Agente.
   *  NULL = no eligió = `auto`. Es un ajuste de la PERSONA, no del proyecto:
   *  en Claude Code `effortLevel` vive junto a `model` y `language`. */
  agentEffort: text("agentEffort"),
  /** El escritor que el usuario fijó para Crear (`reasoner` | `visual_critic`).
   *  NULL = no eligió = la fila «Automático», que es lo que decide la imagen.
   *  Igual que `agentEffort`: un ajuste de la PERSONA, no del proyecto — en
   *  Claude Code la elección del selector se guarda en los ajustes del usuario
   *  y vale para las sesiones nuevas, no en el proyecto abierto. Guarda el PAPEL, nunca un id de modelo: así el modelo y su
   *  tarifa siguen viajando juntos en `MODEL_POLICY`.
   *
   *  ⚰️ SIN USO desde el 2026-10-06: el selector y Crear se retiraron
   *  (plans/crear-es-len, tarea 12) y ya nadie la lee ni la escribe. La
   *  columna se queda porque está en producción y quitarla es una migración
   *  aparte, que nadie ha decidido. */
  crearWriter: text("crearWriter"),
  /** «Sugerencias de herramientas» (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): Len may propose a tool
   *  with a «Crear» card. Off until the person turns it on, as DeepSeek's experiment. `npm run tools:migrate`. */
  toolSuggestions: boolean("toolSuggestions").notNull().default(false),
  image: text("image"),
  passwordHash: text("passwordHash"),
  /** When the password was last reset: sessions signed in before it are closed (lib/auth/session-cutoff.ts).
   *  NULL = never. `npm run password-changed:migrate`. */
  passwordChangedAt: timestamp("passwordChangedAt", { mode: "date" }),
  // Subscription tier. The Polar billing webhook (app/api/billing/webhook)
  // flips this to "pro" on an active subscription and back to "free" on
  // revoke. Free-tier limits live in lib/limits.ts + lib/credits.ts.
  plan: text("plan").notNull().default("free"),
  // Role for admin-gated endpoints (template upload/edit/delete). 'user' for
  // everyone by default; flip to 'admin' manually in DB or via seed script.
  role: text("role").notNull().default("user"),
  // Credit balance for AI operations — debited by lib/credits.ts. A fresh
  // row (credits 0, creditsRefreshedAt null) gets its plan allotment granted
  // on the first balance read.
  credits: integer("credits").notNull().default(0),
  creditsRefreshedAt: timestamp("creditsRefreshedAt", { mode: "date" }),
  // When the account got its credits for a confirmed email (lib/credits.ts, 18/12/2026). Null = not yet:
  // the first balance read after the address is proven gives them, once. `npm run verification-bonus:migrate`.
  verificationBonusAt: timestamp("verificationBonusAt", { mode: "date" }),
  // LA IA DE LAS APPS (lib/app-ai, spec local 2026-10-15): el tope al mes que
  // el dueño pone a lo que gastan sus apps, en centicréditos. Nulo = el 25 %
  // de su plan. `npm run app-ai:migrate`.
  appAiCap: integer("appAiCap"),
  // THE PERSON'S OWN ASSISTANT WITH VISITORS (spec local 2026-11-06-asistente-propio, §4.7): the month's cap on what
  // the account's visitors spend, in centicredits. Null = a quarter of the plan. `npm run assistants:migrate`.
  assistantVisitorCap: integer("assistantVisitorCap"),
  // Polar (Merchant-of-Record) billing linkage. Set by the billing webhook
  // from the subscription it receives; userId is passed to Polar as the
  // checkout's customer_external_id + metadata so the webhook maps back here.
  polarCustomerId: text("polarCustomerId"),
  polarSubscriptionId: text("polarSubscriptionId"),
  // Last subscription status Polar reported: 'active' | 'trialing' |
  // 'canceled' | 'past_due' | … . null = never subscribed.
  subscriptionStatus: text("subscriptionStatus"),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  // Public creator identity (community/explore). Null until the user claims a
  // handle. Slug ^[a-z0-9_]{3,20}$, lowercase, globally unique.
  handle: text("handle").unique(),
  bio: text("bio"),
  avatarUrl: text("avatarUrl"),
  // EL PERFIL (docs/superpowers/specs/2026-10-10-profile-design.md): hasta 4
  // enlaces y hasta 6 proyectos fijados. `npm run profile:migrate`.
  links: jsonb("links").$type<{ url: string }[]>(),
  pinnedProjectIds: jsonb("pinnedProjectIds").$type<string[]>(),
});

export const accounts = pgTable(
  "accounts",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.providerAccountId] }),
  ],
);

export const sessions = pgTable("sessions", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable(
  "verificationTokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.identifier, table.token] }),
  ],
);

// One row per project. The rendered HTML document lives in the `data` JSONB
// column ({ html }) — the same artifact whether the page came from AI
// generation, a template clone, or pasted HTML.
export const projects = pgTable(
  "projects",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    brief: text("brief").notNull(),
    // Lifecycle state. 'draft' until the user explicitly publishes (which
    // creates a hosted page in Phase 4). 'archived' hides the project from
    // the default list view without deleting it.
    status: text("status").notNull().default("draft"),
    // Community listing axis. 'private' (default) = not listed anywhere;
    // 'public' = shown in /explore + owner's /@handle; 'hidden' = pulled by an
    // admin (owner keeps the project, it just stops listing).
    visibility: text("visibility").notNull().default("private"),
    // Lineage when this project was created via Remix of a public page.
    remixedFromId: text("remixedFromId").references(
      (): AnyPgColumn => projects.id,
      { onDelete: "set null" },
    ),
    // How many times THIS project was remixed by others.
    remixCount: integer("remixCount").notNull().default(0),
    // LEN WATCH (spec local 2026-10-30-len-watch, §5.5): set, this project is the hidden working copy of a fix —
    // a worktree of the parent, on its branch `len-watch/<incident>`. Never listed, never published under its own
    // name; it goes with its parent. `npm run len-watch:migrate`.
    parentProjectId: text("parentProjectId").references(
      (): AnyPgColumn => projects.id,
      { onDelete: "cascade" },
    ),
    // When it entered the feed (feed "recent" ordering). Null = never public.
    listedAt: timestamp("listedAt", { mode: "date" }),
    // Short labels surfaced on the list cards. Auto-populated from the
    // intent (industry + tone) when the project is created.
    tags: text("tags").array().notNull().default(sqlOp`'{}'::text[]`),
    // Set when the project gets published (Phase 4). Lets the list page
    // show "deployed at example.com" inline. Kept around alongside `subdomain`
    // for one release while the UI migrates — derive from subdomain in code.
    deployUrl: text("deployUrl"),
    // Hero image URL pulled out of `data` for cheap thumbnail rendering
    // without having to deserialize the whole JSONB on listing pages.
    thumbnailUrl: text("thumbnailUrl"),
    // Per-project favicon / brand mark. Auto-extracted from the HTML's
    // <link rel="icon"> at first publish (data: URIs get uploaded to R2)
    // and overridable from the Inspector panel. Used as the favicon on
    // the published page, the badge in /projects cards, the 16x16 icon
    // beside the project name in the TopBar, and the fallback og:image.
    // Null = no logo set; UI surfaces fall back to a coral-circle SVG
    // with the project's initial letter (lib/branding/default-logo.ts).
    logoUrl: text("logoUrl"),
    // ⚰️ AQUÍ ESTABA `profileId` — el perfil de negocio del que se sembraba
    // esta página. Se fue con la tabla el 2026-08-31: su último escritor murió
    // en la retirada del perfil y la columna se quedó sin quien la llenara.
    data: jsonb("data").$type<ProjectData>().notNull(),
    // Per-project AI context — user-controlled instructions that get
    // prepended to every Chat tab prompt sent to the chat model.
    // Equivalent to Claude.ai's "Project instructions" feature: persistent
    // system-prompt-level context that travels across regen turns.
    // Distinct from the immutable `brief` column above (which is the
    // original orchestrator brief / synthetic placeholder set at project
    // creation).
    userBrief: text("userBrief"),
    // Session 11 — claimed subdomain (e.g. `acme` → acme.openlen.com).
    // UNIQUE constraint enforces global uniqueness; clearing it
    // (unpublish) frees it for immediate re-claim. The unique index
    // doubles as the lookup index for "does sub X exist".
    subdomain: text("subdomain").unique(),
    // Timestamp of the most-recent successful publish. Null = not
    // currently published. Republish overwrites this.
    publishedAt: timestamp("publishedAt", { mode: "date" }),
    // The BYTES that went live. Despite the name this is NOT a copy of
    // `data.html`: publish stores the ensurePageMeta + ensureSocialOgImage
    // output, and rollback stores the fully-optimized release read back off
    // disk (readRelease). scripts/analytics/republish-with-snippet.ts ships
    // this straight to /var/www, so it must keep meaning "what we served".
    // Drift detection does NOT use it any more — see publishedHomeHash.
    publishedHtml: text("publishedHtml"),
    // Fingerprint of `data.html` (the SOURCE) at the moment of publish —
    // hashHomeDoc in lib/projects.ts. Exists because publishedHtml drifted
    // into meaning "served bytes": comparing it against data.html was
    // transformed-vs-raw, so the "unpublished changes" pill was lit on every
    // published page, always. Same shape and same NULL semantics as
    // publishedPagesHash: NULL = published before this column (or after a
    // rollback, where the live source is unknown), and those rows fall back
    // to the legacy comparison until their next publish heals them.
    publishedHomeHash: text("publishedHomeHash"),
    // Fingerprint of data.pages at the moment of publish (hashSitePages in
    // lib/projects.ts; "" = published with zero pages). Lets the drift pill
    // light up on subpage edits without storing every page's html twice.
    // NULL = published before this column existed (or after a release
    // rollback, where the live pages are unknown) — pages are then skipped
    // by the comparison, so legacy rows never show a false "changed".
    publishedPagesHash: text("publishedPagesHash"),
    // LA CARPETA (pieza 9 de Len 2.5): la huella de sus ficheros publicables
    // (`folderFingerprint`, lib/projects/files-hash.ts), al día con cada
    // escritura (lib/backend/files.ts), y la de la última publicación.
    // Distintas ⇒ «cambios sin publicar». Sin carpeta, las dos NULL.
    filesHash: text("filesHash"),
    publishedFilesHash: text("publishedFilesHash"),
    // LAS VARIABLES DE ENTORNO (spec local 2026-10-10): la huella de las de
    // PRODUCCIÓN del ajuste (`envHashOf`, lib/apps/env/hash.ts), al día con cada
    // guardado, y la de la última publicación. Distintas ⇒ «cambios sin
    // publicar». Sin variables, NULL. `npm run env-vars:migrate`.
    envHash: text("envHash"),
    publishedEnvHash: text("publishedEnvHash"),
    // First 12 chars of sha256(optimized published HTML). Points at the
    // on-disk release dir under /var/www/openlen/<sub>/releases/<sha>/.
    // The TopBar "Previous deploys" UI joins this against listReleases()
    // to identify which entry is currently live. Updated atomically with
    // publishedHtml.
    publishedReleaseSha: text("publishedReleaseSha"),
    // EL TOPE DE LOS MIEMBROS (compartir el proyecto): cuántos créditos al mes
    // pueden gastar con Len, entre todos, quienes no son el dueño. Paga siempre
    // el dueño —como un canal en Claude Tag, que paga la organización—; esto es
    // lo que impide que un miembro le vacíe el saldo. NULL = sin tope.
    // `npm run miembros:migrate`.
    topeMensualMiembros: integer("topeMensualMiembros"),
    // ⚰️ LAS DOS COLUMNAS DE LA CÁPSULA se retiraron el 2026-08-26. El
    // JavaScript del modelo vive DENTRO de `data.html` y de cada
    // `data.pages[slug].html`, como cualquier `<script>` de cualquier página.
    // `generatedRuntime` y `pageRuntimes` siguen EXISTIENDO en la base — se
    // dejan de escribir y de leer, y el DROP puede esperar a que nadie las
    // eche de menos. COMPROBADO el 2026-09-05: cero apariciones en código, sólo
    // en prosa. Encima de esta lápida sobrevivían catorce líneas describiendo
    // la cápsula como viva —dónde guarda el hash, por qué vive fuera de `data`,
    // qué ruta no tiene que acordarse de limpiarla—, cortadas a mitad de frase
    // por la propia lápida. Quien leía de arriba abajo se creía la primera
    // mitad y nunca llegaba a la segunda.
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("projects_userId_idx").on(table.userId, table.updatedAt),
    index("projects_userId_status_idx").on(table.userId, table.status),
    index("projects_visibility_listedAt_idx").on(
      table.visibility,
      table.listedAt,
    ),
  ],
);

// ⚰️ AQUÍ VIVÍA `businessProfiles` — «Mi negocio», la identidad reutilizable
// del usuario. Se retiró por pasos entre el 2026-08-30 y el 2026-08-31: primero
// el botón flotante, luego el Agente, la creación, la publicación y el taller;
// al final la tabla se quedó con 16 filas que nadie leía ni escribía.
//
// Las 16 quedaron respaldadas FUERA del repo (el disco de Jesús) y verificadas
// fila por fila contra producción antes de tirarla.
//
// Lo que la sustituye: el modelo escribe los datos DENTRO del documento, y
// entonces son del dueño — se mueven, se recolorean y se BORRAN como cualquier
// otra cosa de su página. El perfil no se podía quitar, y ése fue su fallo.

// Per-project version history. Each row snapshots a moment in the project's
// HTML lifecycle — clone, chat-applied redesign, publish, paste. The Versions
// sidebar lists these (newest first) so users can restore to any point.
//
// Capped at 50 unpinned rows per (project, page) scope — the helper module
// evicts the oldest beyond that; pinned rows are exempt (≤10 per project,
// enforced at pin time). Full HTML stored per row (50-100KB typical), which
// Neon handles fine. If this becomes a cost problem, switch to diff-based
// storage later (no API change required).
export const projectVersions = pgTable(
  "projectVersions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // What triggered this snapshot — drives the source pill in the UI and
    // optionally filtering ("show me only chat versions"). Free-form string,
    // but the helper module narrows to: "initial" | "chat" | "publish" |
    // "restore" | "manual".
    source: text("source").notNull(),
    // Human-readable label (truncated chat prompt, "Published to X", etc.).
    // QUIÉN pidió el cambio (compartir el proyecto: `lib/projects/autor-del-cambio.ts`).
    // NULL = sin autor conocido (fila anterior, o un camino sin sesión).
    autorId: text("autorId"),
    label: text("label").notNull(),
    // Full HTML at this snapshot. text() not jsonb — html is opaque to us.
    html: text("html").notNull(),
    // Multi-page: which document this snapshots. NULL = the home document
    // (data.html); a slug = data.pages[slug].html. Restore writes back into
    // the same slot, so a /pricing snapshot can never overwrite home.
    page: text("page"),
    // Pinned versions survive eviction (and show a pin in the timeline).
    pinned: boolean("pinned").notNull().default(false),
    // Baseline: el "original" al que regresa «Volver al original». La versión
    // initial nace baseline; un rediseño IA completo aplicado se vuelve el
    // nuevo baseline (gana la fila isBaseline más reciente del scope).
    // Exenta de evicción — el original nunca se autoborra.
    isBaseline: boolean("isBaseline").notNull().default(false),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("projectVersions_projectId_createdAt_idx").on(
      table.projectId,
      table.createdAt,
    ),
  ],
);

// Per-project Chat-tab transcript — an append-only log of design turns.
//
// One row per settled turn. Appending = INSERT, so two browser tabs editing
// the same project interleave instead of clobbering a shared blob (the v0 /
// claude.ai model: the server log is the source of truth, the client a view).
// Capped at 50 rows per project — the helper evicts the oldest. HTML
// revisions are NOT here — those live in projectVersions.
export const projectChatMessages = pgTable(
  "projectChatMessages",
  {
    // The turn id — generated client-side (crypto.randomUUID) so the
    // optimistic UI row and the DB row share one identity. PK ⇒ a retried
    // append of the same turn is an idempotent no-op.
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userText: text("userText").notNull(),
    // The image the user attached to this turn, if any. Crear es Len
    // (2026-10-06): hasta 4 — UNA se guarda como objeto (como siempre) y dos o
    // más como lista. Sin migración: se lee con `photosOf`
    // (lib/projects/chat-photos.ts).
    attachedImage: jsonb("attachedImage").$type<ChatPhoto | ChatPhoto[]>(),
    // LOS PDF DEL MENSAJE (26/10): ficheros que Len lee con Read cuando decide,
    // como en Claude Code (lib/projects/chat-files.ts). NULL = ninguno.
    // `npm run chat-conversations:migrate`.
    attachedFiles: jsonb("attachedFiles").$type<AttachedFile[]>(),
    assistantReasoning: text("assistantReasoning").notNull(),
    // Multi-page: which document this turn edited. NULL = the home document
    // (data.html); a slug = data.pages[slug].html. Mirrors projectVersions.page.
    page: text("page"),
    // F2: agent-mode tool cards (final states only) — NULL for ai-design
    // turns and pre-F2 rows. Confirm cards are never stored here (see
    // chat-panel.tsx's persistTurn comment).
    actions: jsonb("actions").$type<
      // `warning` desde el 2026-09-04 (ver `agent-action-card.tsx`). Es JSONB,
      // así que no hay migración: las filas viejas traen los tres de antes.
      { tool: string; status: "running" | "done" | "warning" | "error"; summary: string }[]
    >(),
    // F2: true when the turn changed no document (answer-only/settings-only
    // agent turn) — NULL/false everywhere else, including every pre-F2 row.
    noDocChange: boolean("noDocChange"),
    // EL DIARIO DEL TURNO — qué devolvió cada herramienta, podado de bulto.
    //
    // `actions` de arriba es la VISTA (la tarjeta que se pinta); esto es el
    // almacén. La diferencia se midió el 2026-09-10 contra producción:
    // `cambiar_tema` falló las dos veces que un usuario pidió un color y el
    // motivo no existe en ninguna parte, porque el `summary` guardado era
    // literalmente «cambiar_tema». Es la forma de Claude Code, que
    // guarda `toolUseResult` junto al mensaje y pinta el resumen aparte.
    //
    // Lo escribe EL SERVIDOR (app/api/agent/route.ts), no el navegador: el
    // turno que revienta es justamente el que hay que poder leer después.
    // NULL = turno sin herramientas, o fila anterior a esta columna.
    toolResults: jsonb("toolResults").$type<
      { tool: string; ok?: boolean; respuesta: Record<string, unknown> }[]
    >(),
    // LA TRANSCRIPCIÓN DEL TURNO (H4 de Len 2.x, 2026-09-26) — lo que vio el
    // modelo, con los argumentos y los resultados enteros, más la huella de lo
    // leído. De aquí sale el historial del turno siguiente, como en Claude Code,
    // en vez del que manda el navegador. Lo escribe SÓLO el servidor. El tipo
    // vive en `lib/agent/transcripcion.ts`. NULL = turno anterior a H4, o del
    // Chat (ai-design): el historial cae a `userText` + `assistantReasoning`.
    transcript: jsonb("transcript").$type<TranscripcionGuardada>(),
    // 'applied' on insert; flipped to 'reverted' by Undo. 'error' turns are
    // never persisted (transient — they changed nothing).
    // QUIÉN pidió el turno, cuando no fue el dueño (compartir el proyecto): el
    // turno lo paga el dueño, pero el historial dice quién lo pidió. NULL = el
    // dueño, o una fila anterior a esta columna. `npm run miembros:migrate`.
    autorId: text("autorId"),
    // Pedido con `@Len` desde un hilo del código (lib/projects/hilos.ts): el
    // hilo, el fichero y la línea, para la etiqueta del chat. NULL = desde el chat.
    // `npm run hilos:migrate`.
    origen: jsonb("origen").$type<TurnOrigin>(),
    // EL CHAT DEL EQUIPO (docs/superpowers/specs/2026-10-07-chat-del-equipo-design.md):
    // NULL = un turno con Len (todo lo de siempre); "persona" = un mensaje entre
    // personas del proyecto, sin respuesta de Len. Sin migración de datos: las
    // filas de antes son turnos.
    tipo: text("tipo"),
    // A quién menciona la fila (ids de usuario): en un mensaje entre personas, y
    // en un turno con Len que además menciona a alguien.
    menciones: jsonb("menciones").$type<string[]>(),
    status: text("status").notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    // THE CHAT IT BELONGS TO (spec local 2026-11-28-varios-chats-como-claude-code): the id of an `agentChats` row,
    // like a Claude Code session id — Len's chats and an agent's alike, team messages included. NULL only for rows
    // written before `npm run agent-chats:migrate` (it sweeps them into the project's fallback chat).
    conversation: text("conversation"),
    // Lo que COBRÓ el turno, en centicréditos, y lo que tardó. Los escribe
    // SÓLO el servidor al cerrar la fila (lo sabe él); el cierre del turno los
    // enseña y así no desaparecen al recargar. NULL = fila anterior a esto.
    centicredits: integer("centicredits"),
    durationMs: integer("durationMs"),
    // POR QUÉ PARÓ el turno, si no terminó (A5 de Len 3.1, como el `turn/end`
    // de DeepSeek): un `AgentErrorCode`. Lo escribe SÓLO el servidor al cerrar
    // la fila; el aviso del chat sale de aquí también al recargar. NULL = terminó,
    // o fila anterior a esto. `npm run chat-conversations:migrate`.
    endReason: text("endReason"),
    // LA MARCA DEL RESUMEN (A11, como el `compact_boundary` de Claude Code): lo
    // que vio el modelo tras resumir en este turno. El historial del siguiente
    // arranca aquí. NULL = el turno no resumió. `npm run chat-conversations:migrate`.
    compaction: jsonb("compaction").$type<CompactionMark>(),
  },
  (table) => [
    index("projectChatMessages_projectId_createdAt_idx").on(
      table.projectId,
      table.createdAt,
    ),
    index("projectChatMessages_projectId_conversation_idx").on(
      table.projectId,
      table.conversation,
    ),
  ],
);

// THE CHATS (spec local 2026-11-28-varios-chats-como-claude-code, step 2a): one row per chat, as Claude Code keeps one
// session per id. `projectId` is where its rows live (the project for Len, the home for an agent); `assistantId` NULL =
// Len. `lastPersonAt` = the last time a PERSON wrote in it: the fallback chat of a client that names none is the newest
// of these, never one only the server opened. `npm run agent-chats:migrate` (scripts/agent-chats-migrate-sql.ts).
export const agentChats = pgTable(
  "agentChats",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    assistantId: text("assistantId"),
    /** Generated like Claude Code's session title; '' until then. */
    title: text("title").notNull().default(""),
    /** Set by a person (rename): always wins over `title`. */
    customTitle: text("customTitle"),
    titleAttempts: integer("titleAttempts").notNull().default(0),
    createdBy: text("createdBy"),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    lastActiveAt: timestamp("lastActiveAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    lastPersonAt: timestamp("lastPersonAt", { mode: "date", withTimezone: true }),
    deletedAt: timestamp("deletedAt", { mode: "date", withTimezone: true }),
    /** A scheduled task's run (as Claude Code, every run is a session of its own): listed under its task in the clock,
     *  out of the chats list until a person writes in it. */
    scheduledTaskId: text("scheduledTaskId"),
    /** CHILD CHATS (spec local 2026-12-24-chats-hijos): the chat whose Len opened this one; null = nobody's child. */
    parentChatId: text("parentChatId"),
    /** The mode its turns run in when the server starts them (null: Len). */
    mode: text("mode"),
    childState: text("childState").$type<import("@/lib/agent-chats/children/policy").ChildState>(),
    /** Times its children's results woke it since a person last wrote in it. */
    childWakes: integer("childWakes").notNull().default(0),
  },
  (t) => [index("agentChats_owner_idx").on(t.projectId, t.assistantId, t.lastActiveAt), index("agentChats_parent_idx").on(t.parentChatId)],
);
export type AgentChatRow = typeof agentChats.$inferSelect;

// ¿TE SIRVIÓ? — 👍/👎 de un turno del chat, con sus motivos (plans/new-chat/,
// decisión de Jesús del 03/10). Uno por turno y persona: votar otra vez lo
// cambia. Sin clave foránea al turno a propósito: el turno puede no haber
// llegado a la base todavía (lo guarda el navegador al cerrar) y su recorte lo
// borraría; el voto no tiene por qué irse con él. Se borra con el proyecto.
export const chatTurnFeedback = pgTable(
  "chatTurnFeedback",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    turnId: text("turnId").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** "up" | "down". */
    rating: text("rating").notNull(),
    /** Los motivos elegidos (códigos de `lib/chat/feedback.ts`). */
    reasons: jsonb("reasons").$type<string[]>(),
    note: text("note"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("chatTurnFeedback_turnId_userId_uq").on(table.turnId, table.userId),
    index("chatTurnFeedback_projectId_idx").on(table.projectId),
  ],
);

// Lead-capture submissions from published pages. A visitor submits any
// <form> on a published OpenLen page → POST /api/f/<sub> → one row here.
// `data` is the submitted fields as-is (honeypot stripped); `meta` carries
// IP / user-agent for spam triage. Cascade-deletes with the project.
export const formSubmissions = pgTable(
  "formSubmissions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // The submitted form fields — { [name]: value }.
    data: jsonb("data").$type<Record<string, string>>().notNull(),
    // IP + user-agent + referer, plus derived country / device / browser
    // (matching what the public form endpoint forwards to the notification
    // email). All optional — older rows predate the derived fields, newer
    // ones backfill from Cloudflare + UA parsing.
    meta: jsonb("meta").$type<{
      ip?: string;
      ua?: string;
      ref?: string;
      country?: string | null;
      device?: string | null;
      browser?: string | null;
      /** Site page the form lives on (null/absent = home) — lead triage
       *  for multi-page sites. */
      page?: string | null;
      /** Session visitor id (lib/analytics/cid.ts) — joins this lead back to
       *  its view in pageEvents for funnel + source attribution. Absent on a
       *  native no-JS POST (the hidden input is JS-populated) = "untracked". */
      cid?: string;
      /** Active A/B experiment variant tag (`<expId>:<a|b>`) baked statically into
       *  published forms or stamped from sessionStorage on secondary pages. */
      ab?: string;
    }>(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    // Visto POR FORMULARIO (plans/len-resultados/diseno.md §6). Un formulario
    // está visto si tiene esto O si llegó antes de `users.lastSeenLeadsAt`: la
    // regla vive en `lib/resultados/visto.ts` (`condicionSinVer`), y sólo ahí.
    seenAt: timestamp("seenAt", { mode: "date" }),
    /** The form it came from (the same id `notifyOwner` resolves): an event task watches one form (spec local
     *  2026-11-03-len-que-avisa, §7.2). Null on rows before it. */
    formId: text("formId"),
  },
  (table) => [
    index("formSubmissions_projectId_createdAt_idx").on(
      table.projectId,
      table.createdAt,
    ),
  ],
);

// Generic rate-limit event log. Each row is "thing X happened at time Y for
// key K". Limit checks count rows in a sliding window. Keys are namespaced
// so the same table covers per-user quotas (`user:<id>:generate`), per-IP
// auth abuse limits (`ip:<addr>:register`), etc. Periodic cleanup deletes
// rows older than 31 days.
export const rateLimitEvents = pgTable(
  "rateLimitEvents",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    key: text("key").notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [index("rateLimitEvents_key_createdAt_idx").on(table.key, table.createdAt)],
);

// Curated templates registry — replaces the static TEMPLATES array that
// previously lived in components/templates/_registry.ts. The HTML body for
// each template is stored in object storage (R2 in prod, filesystem
// fallback in dev) keyed by `storageKey`. `contentHash` is the first 12
// chars of sha256(html) and is embedded in storageKey for immutable cache
// busting — uploading a new version creates a new object, the old one
// stays as a no-cost orphan until a periodic GC runs.
//
// The 'id' is the human-readable slug (e.g. 'anchor'), used directly in
// URLs and as the primary key. Renames require a manual SQL update + a
// /api/projects/from-template that already cloned this id keeps working
// because the clone copies the HTML at clone time.
export const templates = pgTable(
  "templates",
  {
    id: text("id").primaryKey(), // slug — 'anchor', 'mirror', etc.
    name: text("name").notNull(),
    family: text("family").notNull(), // 'technical-minimal' | 'editorial' | 'commerce'
    accent: text("accent").notNull(), // hex color like '#5E6AD2'
    pitch: text("pitch").notNull(),
    description: text("description").notNull(),
    mode: text("mode").notNull(), // 'dark' | 'light' | 'cream'
    visualMetadata: jsonb("visualMetadata").$type<Record<string, unknown>>(),

    // Reference to the HTML body in object storage.
    storageKey: text("storageKey").notNull(),
    storageUrl: text("storageUrl").notNull(), // resolved public URL, cached
    contentHash: text("contentHash").notNull(), // sha256 first 12 chars
    size: integer("size").notNull(),

    // Extra pages for MULTI-PAGE templates (e.g. Home + Tienda + product fichas).
    // Each {slug, html}; cloned verbatim into project.data.pages by
    // /api/projects/from-template. Stored inline (read once at clone time) —
    // the home HTML still lives in object storage (storageKey/storageUrl).
    pages: jsonb("pages").$type<Array<{ slug: string; html: string }>>(),

    // Pre-rendered preview thumbnail for the gallery + homepage cards.
    // Generated by `npm run templates:thumbnails` (Puppeteer + sharp). Null
    // until the script has run for this template; the marketing TemplateCard
    // falls back to the live iframe when null. Filename pattern:
    // `thumbnails/<id>-<contentHash>.webp` — same bucket as HTML so it
    // shares the cache + CDN config.
    thumbnailUrl: text("thumbnailUrl"),

    // Small right-sized AVIF tile (~600px wide vs thumbnailUrl's 1280px) for
    // the gallery wall + workspace picker cards. Generated by
    // `npm run templates:tiles`. Null until that script has run; consumers
    // fall back to thumbnailUrl, then the live iframe. Filename pattern:
    // `tiles/<id>-<contentHash>.avif`.
    tileUrl: text("tileUrl"),

    // Full-page render of the template, used as a multimodal REFERENCE image
    // fed into the AI generation calls (Quality S2). Distinct from
    // thumbnailUrl: that's a viewport-clipped AVIF *card* (~1280×800,
    // above-the-fold); this is a full-page JPG capturing the whole aesthetic
    // (density, spacing, section rhythm) so Gemini can match the quality bar.
    // Generated by `npm run templates:capture-screenshots` (Puppeteer,
    // fullPage). Null until that script has run for this row. Filename
    // pattern: `screenshots/<id>-<contentHash>.jpg`. NEVER served to a
    // published page — it is reference-only input to the model.
    screenshotUrl: text("screenshotUrl"),

    // Marks "top-tier" templates that get a dedicated Featured section at
    // the top of the /templates gallery + an accent badge on their card.
    // Curated by hand — flip via `templates:add --featured` or directly in
    // the DB. The default is false, so unflagged templates render in their
    // normal family group with no visual elevation.
    featured: boolean("featured").notNull().default(false),

    // Lifecycle. 'published' shows in gallery; 'draft' is in-progress;
    // 'archived' is soft-deleted (R2 object still exists for rollback).
    status: text("status").notNull().default("published"),

    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
    publishedAt: timestamp("publishedAt", { mode: "date" }),
  },
  (table) => [
    index("templates_status_family_idx").on(table.status, table.family),
  ],
);

// Curated social-post templates (Marketing Kit). Mirror of `templates`:
// metadata here, HTML body in R2 under posts/<id>-<hash>.html.
// ⚠️ SIN LECTOR desde el 2026-10-08: la sección Marketing se quitó para
// rehacerla mejor, y con ella su tienda (`lib/marketing/post-templates/`) y su
// CLI. La tabla y sus filas se quedan a propósito —borrar datos de producción
// no entraba en «quitar la sección»— para que la nueva decida qué aprovecha.
export const postTemplates = pgTable("postTemplates", {
  id: text("id").primaryKey(), // slug — 'promo-restaurante-01'
  name: text("name").notNull(),
  register: text("register").notNull(), // 'restaurante' | 'belleza' | 'gym' | 'consultorio' | 'tienda' | 'oficios' | 'general'
  format: text("format").notNull(), // 'square' (1080×1080) | 'story' (1080×1920)
  goal: text("goal").notNull(), // 'promo' | 'anuncio' | 'testimonio' | 'info'
  storageKey: text("storageKey").notNull(),
  storageUrl: text("storageUrl").notNull(),
  contentHash: text("contentHash").notNull(),
  size: integer("size").notNull(),
  status: text("status").notNull().default("draft"), // 'draft' | 'published' | 'archived'
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  updatedAt: timestamp("updatedAt").notNull().defaultNow(),
  publishedAt: timestamp("publishedAt"),
});

// Curated GLB model catalog — 3D assets served from R2 (defaults to the
// `openlen-images` bucket / images.openlen.com under a `models/` key prefix;
// override via R2_MODELS_BUCKET / R2_MODELS_PUBLIC_URL for a dedicated bucket).
// Mirrors the `templates` table structure: metadata here, binary body keyed as
// `models/<id>-<contentHash>.glb` in object storage.
//
// The 'id' is the human-readable slug (e.g. 'glass-sphere') used as the
// primary key and storage-key prefix. Renames require a manual SQL update.
export const models = pgTable(
  "models",
  {
    id: text("id").primaryKey(), // slug — 'glass-sphere', 'chrome-bolt', etc.
    name: text("name").notNull(),
    family: text("family").notNull(), // 'product' | 'decorative' | 'prop' | 'character' | 'mechanical'
    author: text("author").notNull().default("OpenLen"),
    pitch: text("pitch").notNull(),
    description: text("description").notNull(),

    // Reference to the GLB binary in object storage.
    storageKey: text("storageKey").notNull(),
    storageUrl: text("storageUrl").notNull(), // resolved public URL, cached
    contentHash: text("contentHash").notNull(), // sha256 first 12 chars
    size: integer("size").notNull(),

    // Optional Gemini-generated scene spec (lights, camera, env, material
    // overrides). Stored inline so the 3D runtime can load it in one DB row
    // without a second storage fetch.
    sceneSpec: jsonb("sceneSpec").$type<Record<string, unknown>>(),

    // Searchable tags (e.g. ['glass', 'sphere', 'transparent']).
    tags: text("tags").array().notNull().default(sqlOp`'{}'::text[]`),

    // SPDX license. 'cc0' = public domain; 'cc-by-4.0' = attribution.
    license: text("license").notNull().default("cc0"),

    // Pre-rendered preview images (same bucket as GLB). Null until the
    // thumbnailing script has run for this row.
    thumbnailUrl: text("thumbnailUrl"), // WebP viewport card
    tileUrl: text("tileUrl"),           // AVIF gallery tile (~600px)
    previewImageUrl: text("previewImageUrl"), // Full-size reference render

    // Marks top-tier models surfaced first in the picker. Flip via DB or CLI.
    featured: boolean("featured").notNull().default(false),

    // Lifecycle. 'published' shows in picker; 'draft' is in-progress;
    // 'archived' is soft-deleted (R2 object still exists for rollback).
    status: text("status").notNull().default("published"),

    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
    publishedAt: timestamp("publishedAt", { mode: "date" }),
  },
  (table) => [
    index("models_status_family_idx").on(table.status, table.family),
  ],
);

// Per-page analytics events — append-only log of pageviews + outbound clicks
// from published OpenLen pages. The tracker snippet injected at publish time
// fires a `sendBeacon` to POST /c/<projectId> on every view + every external
// link click. We store no IPs, no cookies, no raw UA — `country` is the
// 2-letter ISO from Cloudflare's CF-IPCountry header, `uaHash` is a salted
// sha-256 truncated to 12 chars (groups visits from the same device without
// identifying them). Privacy-first by design = no GDPR consent banner needed.
//
// Indexes are sized for the killer query (per-project top links over a
// range) + the time-bucketed visits-over-time aggregation. Raw rows beyond
// 90 days get rolled up into pageEventsDaily by the retention cron.
export const pageEvents = pgTable(
  "pageEvents",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // 'view' (pageview beacon) or 'click' (outbound link beacon). Free-form
    // text in the column for forward-compatibility but the snippet only
    // emits those two values.
    type: text("type").notNull(),
    // For clicks: the absolute href the user navigated to. Null on views.
    // Capped to 2000 chars at insert (the snippet only sends up to 80 for
    // the label, but href can legitimately be longer).
    href: text("href"),
    // For clicks: textContent of the <a>, trimmed + truncated to 80 chars.
    // Lets the Insights tab render "Twitch · LIVE PB attempts" instead of
    // a bare URL. Null on views.
    linkLabel: text("linkLabel"),
    // document.referrer at view time (also forwarded on clicks for context).
    // Capped to 500 chars at insert.
    referrer: text("referrer"),
    // 2-letter ISO from CF-IPCountry. Null when CF isn't in front (dev) or
    // the request didn't originate behind it.
    country: text("country"),
    // 'mobile' | 'desktop' | 'tablet' — coarse, derived from the User-Agent
    // by lib/analytics/parse.ts. We never store the raw UA.
    device: text("device"),
    // 'chrome' | 'safari' | 'firefox' | 'edge' | 'other' — same derivation.
    browser: text("browser"),
    // sha-256(salt + ua + accept-language) truncated to 12 chars. Used only
    // to count 'uniques' over a range — collision rate is negligible at the
    // scales OpenLen sees, and there's no way to invert the hash.
    uaHash: text("uaHash"),
    // Site-page slug the event happened on; null = home (and every event
    // recorded before multipage). Baked into the snippet at publish time,
    // validated against the slug grammar at insert.
    page: text("page"),
    // Session visitor id (lib/analytics/cid.ts) — sessionStorage-scoped, NOT a
    // persistent cross-session identifier, so the privacy-first / no-consent
    // posture above still holds. Joins the funnel: a cid's view → click →
    // (formSubmissions.meta.cid) → (bookings.cid). Null on pre-cid rows and
    // when storage is blocked.
    cid: text("cid"),
    // First-touch acquisition source for the session, frozen client-side and
    // sent on the view beacon: { utmSource?, utmMedium?, utmCampaign?, ref? }
    // (ref = cross-origin referrer host). Null when nothing identifiable. See
    // EventSource in lib/analytics/cid.ts — kept inline here so the schema
    // (imported everywhere) carries no analytics dependency.
    source: jsonb("source").$type<{
      utmSource?: string;
      utmMedium?: string;
      utmCampaign?: string;
      ref?: string;
    }>(),
    /** Active A/B experiment variant tag (`<expId>:<a|b>`, lib/analytics/ab-tag.ts).
     *  Null when no experiment was active for the visitor. */
    ab: text("ab"),
    ts: timestamp("ts", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("pageEvents_projectId_ts_idx").on(table.projectId, table.ts),
    index("pageEvents_projectId_type_ts_idx").on(
      table.projectId,
      table.type,
      table.ts,
    ),
    // Funnel join: distinct cids per stage + first-touch source per cid.
    index("pageEvents_projectId_cid_idx").on(table.projectId, table.cid),
  ],
);

// Daily rollup of pageEvents — written by the retention cron, queried by
// the Insights tab when the requested range is >30 days. Same grain as the
// raw table but pre-aggregated; the composite PK makes the daily upsert a
// natural ON CONFLICT DO UPDATE. `uniques` is the count-distinct of uaHash
// from the rolled-up day.
export const pageEventsDaily = pgTable(
  "pageEventsDaily",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    type: text("type").notNull(),
    // For clicks: the href (matches pageEvents.href). Empty string '' for
    // views (composite PK columns can't be null in Postgres).
    href: text("href").notNull().default(""),
    country: text("country").notNull().default(""),
    device: text("device").notNull().default(""),
    count: integer("count").notNull().default(0),
    uniques: integer("uniques").notNull().default(0),
  },
  (table) => [
    primaryKey({
      columns: [
        table.projectId,
        table.day,
        table.type,
        table.href,
        table.country,
        table.device,
      ],
    }),
    index("pageEventsDaily_projectId_day_idx").on(table.projectId, table.day),
  ],
);

// Custom domains — user-owned hostnames (e.g. `landing.miempresa.com` or
// apex `miempresa.com`) pointed at an OpenLen project. One row per
// (project, hostname) pair; UNIQUE on `domain` enforces global one-claim.
//
// Lifecycle:
//   1. Claim — row inserted with verifiedAt null + a random verificationToken
//      shown to the user as the TXT record value they must add to DNS.
//   2. Verify — POST /api/projects/[id]/domains/[domain]/verify resolves
//      _openlen-challenge.<domain> via DNS, compares against the token, and
//      sets verifiedAt on match. Once verified, Caddy's on_demand_tls `ask`
//      endpoint (GET /api/domains/lookup) returns 200 for this host and
//      Caddy auto-issues a Let's Encrypt cert on the next TLS handshake.
//   3. Serve — incoming requests to the custom domain are rewritten by
//      Caddy to /_custom/<host>/<path> and the Next route resolves the
//      project + subdomain + serves the published HTML from disk.
//
// Cascade-deletes with the project. Releasing (DELETE) frees the domain
// for immediate re-claim by another project.
export const customDomains = pgTable(
  "customDomains",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // Lowercase RFC 1123 hostname. Apex (`miempresa.com`) and subdomains
    // (`landing.miempresa.com`) are both valid. Validation lives in
    // lib/custom-domains.ts.
    domain: text("domain").notNull().unique(),
    // 24-byte random URL-safe string. The user adds it as the value of a
    // TXT record at `_openlen-challenge.<domain>` to prove ownership.
    // Regenerated on every fresh claim; not user-visible after verification.
    verificationToken: text("verificationToken").notNull(),
    // Set when the TXT check succeeds. Null until then. The Caddy ask
    // endpoint gates cert issuance on this column being non-null.
    verifiedAt: timestamp("verifiedAt", { mode: "date" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("customDomains_projectId_idx").on(table.projectId),
    index("customDomains_verifiedAt_idx").on(table.verifiedAt),
  ],
);

// Webhook idempotency ledger — one row per processed Polar webhook delivery,
// keyed by the `webhook-id` header. The billing webhook INSERTs the id with
// ON CONFLICT DO NOTHING before processing; an empty RETURNING means the
// delivery is a duplicate (Polar retries), so the route short-circuits without
// re-applying the subscription state.
export const processedWebhooks = pgTable("processedWebhooks", {
  id: text("id").primaryKey(),
  receivedAt: timestamp("receivedAt", { mode: "date" }).notNull().defaultNow(),
});

// Los recordatorios de renovación ya mandados: uno por persona y por fecha de
// renovación (lib/billing/renewal-reminder.ts). Tabla aparte y no una columna
// de `users`: Drizzle selecciona las columnas declaradas, y una columna nueva
// en `users` entraría en cada consulta de usuarios (el fallo de `agentEffort`).
export const renewalReminders = pgTable(
  "renewalReminders",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    periodEnd: timestamp("periodEnd", { mode: "date" }).notNull(),
    sentAt: timestamp("sentAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.periodEnd] })],
);

// Password reset tokens — separate table so a leaked token only impacts
// password reset and not session/email-verification flows.
export const passwordResetTokens = pgTable("passwordResetTokens", {
  // The hashed token. We store hash, not raw — the raw value lives only in
  // the email we send to the user.
  tokenHash: text("tokenHash").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
});

// ─── Members module — per-site visitor accounts (magic-link login) ──────────
// A member belongs to ONE published site (projects row), never to the platform
// `users` table — visitor identity is site-scoped by design (a member of site A
// is a stranger on site B). Login is passwordless: memberLoginTokens mirrors
// passwordResetTokens (sha256 hash at rest, short TTL, single-use). Applied in
// prod via `npm run members:migrate` (scripts/members-migrate.ts).

export const siteMembers = pgTable(
  "siteMembers",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    email: text("email").notNull(), // stored lowercase, normalized at the edges
    name: text("name"),
    // 'invited' rows (owner pre-approved an email) flip to 'active' on first login.
    status: text("status").$type<"active" | "invited">().notNull().default("active"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    lastLoginAt: timestamp("lastLoginAt", { mode: "date" }),
    // bcrypt hash (cost-12) cuando el miembro se registró con contraseña.
    // Null = miembro sólo-magic-link. Ver lib/auth/visitor-password.ts.
    passwordHash: text("passwordHash"),
    // Cuándo el miembro probó propiedad del correo (magic-link o confirmación).
    // Null = no verificado (signup casual con contraseña). Gobierna el acceso
    // a páginas con candado. Ver lib/members/verification.ts.
    emailVerifiedAt: timestamp("emailVerifiedAt", { mode: "date" }),
  },
  (table) => [
    uniqueIndex("siteMembers_projectId_email_uq").on(table.projectId, table.email),
  ],
);

// El backend de un proyecto: la API de Supabase sobre su propia base de
// Postgres (plans/pages-backend/design.md). Una fila por proyecto que lo usa;
// la base se crea la primera vez que hace falta (`provisionedAt`).
//
// Los secretos van cifrados con `encryptToken` (lib/integrations/crypto.ts):
// la clave secreta (para enseñársela al dueño), el secreto de los JWT y la
// contraseña del rol de desarrollador. La publicable va en claro: va en la
// página.
export const projectBackends = pgTable("projectBackends", {
  projectId: text("projectId")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  /** 20 letras minúsculas: `https://<ref>.<publish host>`. */
  ref: text("ref").notNull().unique(),
  publishableKey: text("publishableKey").notNull().unique(),
  secretKeyHash: text("secretKeyHash").notNull(),
  secretKeyEncrypted: text("secretKeyEncrypted").notNull(),
  jwtSecretEncrypted: text("jwtSecretEncrypted").notNull(),
  dbPasswordEncrypted: text("dbPasswordEncrypted").notNull(),
  /** Lo que cambia de los valores por defecto de GoTrue (lib/backend/auth/config.ts). */
  authConfig: jsonb("authConfig").$type<Record<string, unknown>>().notNull().default({}),
  provisionedAt: timestamp("provisionedAt", { mode: "date" }),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
});

/** Los dos entornos del backend de un proyecto (spec local
 *  2026-10-09-borrador-y-produccion-de-datos): `draft`, lo que usan el lienzo
 *  y Len; `live`, lo que usa la publicada. Su `scope` da la base
 *  (`ol_<scope>`), el prefijo de Storage y el slot de Realtime. El entorno que
 *  ya existía antes de esto conserva `scope` = ref. Mantener en sintonía con
 *  scripts/backend-environments-migrate.ts. */
export const projectBackendEnvironments = pgTable(
  "projectBackendEnvironments",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    environment: text("environment").$type<"draft" | "live">().notNull(),
    scope: text("scope").notNull().unique(),
    jwtSecretEncrypted: text("jwtSecretEncrypted").notNull(),
    /** La contraseña del rol de sólo lectura (sólo `live`); null hasta que Len
     *  lee producción por primera vez. */
    readOnlyPasswordEncrypted: text("readOnlyPasswordEncrypted"),
    /** El ref PROPIO del borrador (spec local 2026-10-11, Parte 3), como el de
     *  una rama de Supabase: `<publicRef>.<publish host>` va SIEMPRE al
     *  borrador, sin mirar el Origin. Lo usan las funciones del borrador (que
     *  llaman sin Origin) y los webhooks de prueba. Null en `live`. */
    publicRef: text("publicRef").unique(),
    provisionedAt: timestamp("provisionedAt", { mode: "date" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.environment] })],
);

// LA CARPETA DEL PROYECTO: los ficheros que no son páginas, como en un proyecto
// de Vercel + Supabase (pieza 9 de Len 2.5) — `/supabase/` (las migraciones del
// backend, que Len aplica con `supabase db push`), `/tests/` y los de la web
// (`js/`, `css/`, `data/*.json`, `sw.js`…). Qué ruta vale lo decide
// lib/agent/ficheros/folder.ts.
export const projectFiles = pgTable(
  "projectFiles",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content").notNull(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.path] })],
);

// Las versiones de los ficheros de la carpeta (pieza 9): el «antes» de cada
// cambio, para deshacer. Aparte de `projectVersions` a propósito: ésa la leen
// el panel de Versiones, el registro de cambios de Len y lo que el dueño tocó a
// mano, todos por PÁGINA; un fichero ahí se colaría en los tres. `content` nulo
// = el fichero no existía (deshacer lo borra). 20 por (proyecto, ruta).
export const projectFileVersions = pgTable(
  "projectFileVersions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content"),
    // QUIÉN pidió el cambio (`lib/projects/autor-del-cambio.ts`). NULL = sin autor conocido.
    autorId: text("autorId"),
    label: text("label").notNull(),
    source: text("source").notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("projectFileVersions_project_path_idx").on(t.projectId, t.path, t.createdAt)],
);

// LO QUE CAMBIÓ CADA TURNO DE LEN, para deshacerlo ENTERO (F2 de las apps web,
// spec local docs/superpowers/specs/2026-10-07-apps-design.md, H7). Una fila
// por fichero que el turno cambió —páginas y carpeta—, con lo que había al
// empezar y lo que dejó al acabar, sacados de las dos fotos que el turno ya
// toma (`lib/agent/cambios-del-turno.ts`). `contentBefore` nulo = no existía;
// `contentAfter` nulo = el turno lo borró. `undoable` falso = cambió pero no se
// deshace con el turno (la base de datos de /supabase, la memoria, los
// ajustes): se guarda sin contenido, para poder DECIR que no vuelve.
// Deshacer comprueba que cada fichero sigue como lo dejó el turno y lo escribe
// todo en UNA sentencia (`lib/projects/deshacer-turno.ts`).
export const projectTurnChanges = pgTable(
  "projectTurnChanges",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** El id del turno: el de su fila en `projectChatMessages`. */
    turnId: text("turnId").notNull(),
    path: text("path").notNull(),
    contentBefore: text("contentBefore"),
    contentAfter: text("contentAfter"),
    undoable: boolean("undoable").notNull(),
    /** Cuándo se deshizo. Un turno deshecho no se deshace otra vez: lo que se
     *  deshace entonces es el deshacer, que tiene su propio turno. */
    undoneAt: timestamp("undoneAt", { mode: "date" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("projectTurnChanges_project_turn_idx").on(t.projectId, t.turnId),
    index("projectTurnChanges_project_createdAt_idx").on(t.projectId, t.createdAt),
  ],
);

export const memberLoginTokens = pgTable("memberLoginTokens", {
  tokenHash: text("tokenHash").primaryKey(),
  projectId: text("projectId")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  // Gated page the visitor was trying to reach; the verify redirect is built
  // from THIS stored value (never from request input) — no open redirect.
  slug: text("slug"),
  expires: timestamp("expires", { mode: "date" }).notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
});

// Member sessions — server-side, opaque, revocable. The cookie carries a raw
// random token; only its sha256 lands here. Supabase-reference posture: their
// refresh tokens are single-use DB rows (revocation + theft containment live
// server-side); our per-member traffic is small enough to collapse that into
// one stateful session layer — no signed bearer tokens, so there is no
// signing key to rotate and deleting a row IS the revocation.
export const memberSessions = pgTable(
  "memberSessions",
  {
    tokenHash: text("tokenHash").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    memberId: text("memberId")
      .notNull()
      .references(() => siteMembers.id, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    // Touched (throttled) on protected fetches — powers "last seen" later.
    lastSeenAt: timestamp("lastSeenAt", { mode: "date" }).notNull().defaultNow(),
    expiresAt: timestamp("expiresAt", { mode: "date" }).notNull(),
  },
  (table) => [index("memberSessions_memberId_idx").on(table.memberId)],
);

// Auth audit trail (Supabase-reference). memberId carries NO foreign key on
// purpose — "removed" events must outlive the member row they describe.
export const memberAuthEvents = pgTable(
  "memberAuthEvents",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    memberId: text("memberId"),
    email: text("email"),
    // link_requested | login | logout | invited | removed
    type: text("type").notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("memberAuthEvents_projectId_createdAt_idx").on(
      table.projectId,
      table.createdAt,
    ),
  ],
);

// ─── Private Chat module — a closed per-space @username messenger ────────────
// NOT the editor AI transcript (projectChatMessages) nor the Site Assistant.
// Visitor identities are @username + password, scoped to ONE project (a member
// of space A is a stranger in space B). Mirrors the members tables: sha256
// session tokens at rest, host-only cookie, delete-row = revocation. Applied in
// prod via `npm run privatechat:migrate` (the `chat:migrate` name is taken).

export const chatUsers = pgTable(
  "chatUsers",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    username: text("username").notNull(), // lowercase, no leading @, normalized at edges
    passwordHash: text("passwordHash"), // nullable: guests + member-linked users have no password
    email: text("email"), // optional — recovery + offline notifications
    // Links a member-auto-identified chat user to its siteMember. No FK by
    // design (mirrors memberAuthEvents.memberId): the /me bridge re-validates
    // via getMemberById + status before reuse, so a stale id is inert; this also
    // keeps test/guest inserts free of a hard member dependency.
    memberId: text("memberId"),
    displayName: text("displayName"),
    role: text("role").$type<"member" | "agent" | "owner">().notNull().default("member"),
    status: text("status").$type<"active" | "blocked">().notNull().default("active"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    lastSeenAt: timestamp("lastSeenAt", { mode: "date" }),
  },
  (table) => [
    uniqueIndex("chatUsers_projectId_username_uq").on(table.projectId, table.username),
    uniqueIndex("chatUsers_projectId_memberId_uq").on(table.projectId, table.memberId),
  ],
);

export const chatSessions = pgTable(
  "chatSessions",
  {
    tokenHash: text("tokenHash").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    chatUserId: text("chatUserId")
      .notNull()
      .references(() => chatUsers.id, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    lastSeenAt: timestamp("lastSeenAt", { mode: "date" }).notNull().defaultNow(),
    expiresAt: timestamp("expiresAt", { mode: "date" }).notNull(),
  },
  (table) => [index("chatSessions_chatUserId_idx").on(table.chatUserId)],
);

export const chatConversations = pgTable(
  "chatConversations",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    aUserId: text("aUserId").notNull(), // normalized pair: aUserId <= bUserId (string compare)
    bUserId: text("bUserId").notNull(),
    lastMessageAt: timestamp("lastMessageAt", { mode: "date" }),
    // Per-conversation last-read timestamps (read receipts). Set to NOW() when
    // the corresponding participant opens the thread (messages GET). Null until
    // first read. aReadAt belongs to aUserId, bReadAt to bUserId.
    aReadAt: timestamp("aReadAt", { mode: "date" }),
    bReadAt: timestamp("bReadAt", { mode: "date" }),
    // Platform user (users.id) currently handling this conversation. Claim =
    // set to self; release = set to null; reassign = owner-only.
    assignedUserId: text("assignedUserId").references(() => users.id, { onDelete: "set null" }),
    assignedAt: timestamp("assignedAt", { mode: "date" }),
    // How the conversation started. null = normal visitor-initiated chat;
    // "ai_handoff" = escalated from the site assistant. Lets Desk badge it.
    origin: text("origin"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("chatConversations_pair_uq").on(table.projectId, table.aUserId, table.bUserId),
    index("chatConversations_a_idx").on(table.aUserId),
    index("chatConversations_b_idx").on(table.bUserId),
  ],
);

export const chatMessages = pgTable(
  "chatMessages",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    conversationId: text("conversationId")
      .notNull()
      .references(() => chatConversations.id, { onDelete: "cascade" }),
    authorId: text("authorId").notNull(), // snapshot, no FK (author may be deleted)
    body: text("body").notNull(), // plaintext; rendered as text, never innerHTML
    createdAt: timestamp("createdAt", { mode: "date", precision: 3 }).notNull().defaultNow(),
    readAt: timestamp("readAt", { mode: "date" }),
  },
  (table) => [
    index("chatMessages_conversation_created_idx").on(table.conversationId, table.createdAt),
  ],
);

export const chatEvents = pgTable(
  "chatEvents",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    chatUserId: text("chatUserId"), // snapshot, no FK
    type: text("type").notNull(), // register | login | logout | blocked | message
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [index("chatEvents_projectId_createdAt_idx").on(table.projectId, table.createdAt)],
);

// Platform users granted Desk access to a project as agents. An agent replies
// AS the business (ownerChatUserId) — the conversation stays 2-participant.
// v1: invite existing OpenLen users only (userId always set on insert).
// uniqueIndex on (projectId, invitedEmail) makes inviteAgent idempotent.
export const chatAgents = pgTable(
  "chatAgents",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: text("userId").references(() => users.id, { onDelete: "cascade" }), // nullable until accepted (v1: always set)
    invitedEmail: text("invitedEmail").notNull(), // stored lowercase
    status: text("status").$type<"invited" | "active">().notNull().default("invited"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    acceptedAt: timestamp("acceptedAt", { mode: "date" }),
  },
  (t) => [
    uniqueIndex("chatAgents_projectId_email_uq").on(t.projectId, t.invitedEmail),
    index("chatAgents_userId_idx").on(t.userId),
  ],
);

// Magic-link invite tokens for chatAgents (non-registered email invites).
// Same security posture as memberLoginTokens: raw token goes in the email,
// only its sha256 is stored here; single-use; 7-day TTL (invitee may need
// to sign up first). Applied via `npm run privatechat:migrate`.
export const chatAgentInviteTokens = pgTable("chatAgentInviteTokens", {
  tokenHash: text("tokenHash").primaryKey(),
  projectId: text("projectId")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  email: text("email").notNull(), // stored lowercase
  expires: timestamp("expires", { mode: "date" }).notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
});

// ─── Compartir el proyecto — miembros del EDITOR ─────────────────────────────
// Quien no es el dueño y puede abrir el proyecto en el editor. A diferencia de
// `chatAgents` (que atienden el chat de visitantes), éstos trabajan en la
// página o la app: `editor` edita, habla con Len y publica; `lector` sólo mira.
// Quién entra a qué lo decide UN sitio: `lib/projects/acceso.ts`.
// `npm run miembros:migrate`.
export const projectMembers = pgTable(
  "projectMembers",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    rol: text("rol").$type<"editor" | "lector">().notNull(),
    invitedBy: text("invitedBy"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("projectMembers_project_user_uq").on(t.projectId, t.userId),
    index("projectMembers_userId_idx").on(t.userId),
  ],
);

// Las invitaciones: el enlace va por correo y sólo se guarda su sha256; de un
// uso, 7 días, y sólo la acepta quien entra con ESE correo (la forma de
// `chatAgentInviteTokens`).
export const projectInvites = pgTable(
  "projectInvites",
  {
    tokenHash: text("tokenHash").primaryKey(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    email: text("email").notNull(), // en minúsculas
    rol: text("rol").$type<"editor" | "lector">().notNull(),
    invitedBy: text("invitedBy").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
    used: boolean("used").notNull().default(false),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("projectInvites_projectId_idx").on(t.projectId)],
);

// Lo que gastó cada miembro con Len, por mes: de aquí sale el tope del
// proyecto y el «quién gastó qué» del dueño. Una fila por proyecto, persona y
// mes ('2026-10'), que se va sumando.
export const projectMemberSpend = pgTable(
  "projectMemberSpend",
  {
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: text("userId").notNull(),
    mes: text("mes").notNull(),
    creditos: integer("creditos").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId, t.mes] })],
);

// ─── Variables de entorno de una app ─────────────────────────────────────────
// Lo que el dueño pone en «Variables de entorno» y su app lee con
// `import.meta.env.VITE_X` (lib/apps/env/). Una fila por nombre y entorno:
// `draft` (el lienzo, los ojos de Len, la terminal) o `production` (la
// publicada). PÚBLICAS por diseño —van dentro del JavaScript que se sirve—, así
// que sin cifrar. No se copian al remezclar ni al duplicar. `npm run env-vars:migrate`.
export const projectEnvVars = pgTable(
  "projectEnvVars",
  {
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    target: text("target").$type<"draft" | "production">().notNull(),
    value: text("value").notNull(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
    updatedBy: text("updatedBy"),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.name, t.target] })],
);

// ─── Hilos en el código — @Len y @persona sobre una línea ─────────────────────
// Un comentario con menciones sobre una línea de un fichero se queda como hilo
// (lib/projects/hilos.ts): @Len lo atiende en un turno y contesta en el hilo;
// a una persona del proyecto le llega un aviso. `npm run hilos:migrate`.
export const codeThreads = pgTable(
  "codeThreads",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    ruta: text("ruta").notNull(),
    linea: integer("linea").notNull(),
    /** La línea tal como estaba al abrir el hilo (el fichero cambia después). */
    codigo: text("codigo").notNull(),
    estado: text("estado").$type<"abierto" | "resuelto">().notNull().default("abierto"),
    creadoPor: text("creadoPor").notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("codeThreads_project_ruta_idx").on(t.projectId, t.ruta)],
);

export const codeThreadMessages = pgTable(
  "codeThreadMessages",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    threadId: text("threadId").notNull().references(() => codeThreads.id, { onDelete: "cascade" }),
    /** NULL = Len. */
    autorId: text("autorId"),
    texto: text("texto").notNull(),
    /** El turno de Len: el que lanzó este mensaje, o el que lo escribió. */
    filaId: text("filaId"),
    /** En un mensaje que le pide algo a `@Len`: lo que hace falta para
     *  retomarlo si el servidor se reinicia antes de que conteste
     *  (`retomarPedidosDelHilo`). */
    pedidoALen: jsonb("pedidoALen").$type<{ idioma: string; url: string }>(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("codeThreadMessages_thread_idx").on(t.threadId, t.createdAt)],
);

/** Una mención a una persona: de aquí salen el aviso y el «sin ver». */
export const codeMentions = pgTable(
  "codeMentions",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    threadId: text("threadId").notNull().references(() => codeThreads.id, { onDelete: "cascade" }),
    messageId: text("messageId").notNull(),
    userId: text("userId").notNull(),
    vistaAt: timestamp("vistaAt", { mode: "date" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("codeMentions_user_idx").on(t.userId, t.projectId)],
);

// LEN.md Y SU MEMORIA (plans/len-md): las notas que Len escribe en
// /.len/memory/. Sin historial, como Claude Code: el cambio se ve en la tarjeta
// del chat. Mantener en sintonía con scripts/len-memory-migrate.ts.
export const lenMemoryNotes = pgTable(
  "lenMemoryNotes",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").$type<"feedback" | "project" | "reference">().notNull(),
    description: text("description").notNull(),
    body: text("body").notNull(),
    /** Quien habló cuando Len la escribió; NULL = una ronda sin nadie delante. */
    authorId: text("authorId"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
    /** Borrada (`rm`): una nota con el mismo nombre la revive. */
    deletedAt: timestamp("deletedAt", { mode: "date" }),
  },
  (t) => [uniqueIndex("lenMemoryNotes_project_name_idx").on(t.projectId, t.name)],
);

/** Las skills de un proyecto (`/.len/skills`) y de una persona (`~/.len/skills`): spec local
 *  2026-10-26-len-skills. Sin FK: `ownerId` es un proyecto o una persona, según `scope`.
 *  La crea `npm run len-skills:migrate` (scripts/len-skills-migrate-sql.ts, mismo SQL). */
export const lenSkills = pgTable(
  "lenSkills",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    scope: text("scope").$type<"project" | "personal">().notNull(),
    ownerId: text("ownerId").notNull(),
    name: text("name").notNull(),
    /** El SKILL.md entero, como lo escribió Len. */
    text: text("text").notNull(),
    authorId: text("authorId"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
    /** Borrada (`rm`): una con el mismo nombre la revive. */
    deletedAt: timestamp("deletedAt", { mode: "date" }),
  },
  (t) => [uniqueIndex("lenSkills_scope_owner_name_idx").on(t.scope, t.ownerId, t.name)],
);

/** WHAT LEN'S `propose_skills` PROPOSED (spec local 2026-11-19-agentes-para-todos, §6.6; final review C2 and I1): kept here,
 *  not in the turn's action — the chat's save cuts an action's summary to 200 characters — so the review card shows it on
 *  every reload, only to the person who asked for it, and «Guardar» saves what the server holds, never what a browser
 *  sends. `baseText` is the skill as it was when an improvement was proposed: the save only goes through over that text.
 *  They go with their project and with the person, as `toolCards` do. Created by `npm run len-skills:migrate`, like
 *  `lenSkills`. */
export const skillProposals = pgTable(
  "skillProposals",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").$type<"new" | "improvement">().notNull(),
    target: text("target"),
    description: text("description").notNull(),
    skillMd: text("skillMd").notNull(),
    baseText: text("baseText"),
    fingerprint: text("fingerprint").notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("skillProposals_person_idx").on(t.personId), index("skillProposals_project_idx").on(t.projectId)],
);

/** Los tipos de subagente de un proyecto (`/.len/agents`) y de una persona (`~/.len/agents`), como
 *  `lenSkills`: spec local 2026-11-01-subagentes-de-len, §6. La crea `npm run subagents:migrate`. */
export const lenAgents = pgTable(
  "lenAgents",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    scope: text("scope").$type<"project" | "personal">().notNull(),
    ownerId: text("ownerId").notNull(),
    name: text("name").notNull(),
    /** El <name>.md entero, como lo escribió Len o la persona. */
    text: text("text").notNull(),
    authorId: text("authorId"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
    /** Borrado (`rm`): uno con el mismo nombre lo revive. */
    deletedAt: timestamp("deletedAt", { mode: "date" }),
  },
  (t) => [uniqueIndex("lenAgents_scope_owner_name_idx").on(t.scope, t.ownerId, t.name)],
);

/** THE PERSON'S OWN ASSISTANT (spec local 2026-11-06-asistente-propio): its name, figure, tone and memory. It is the
 *  person's, born in a project (`homeProjectId`, where its conversation with its owner lives as
 *  `projectChatMessages.conversation = "assistant:<id>"`). Phase 1: one project per assistant, so it goes with it.
 *  Created by `npm run assistants:migrate`. */
export const assistants = pgTable(
  "assistants",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Its address: /<locale>/assistant/<slug>. Unique per person. */
    slug: text("slug").notNull(),
    shape: text("shape").notNull(),
    color: text("color").notNull(),
    /** Her figure, whole (phase 6, lib/figure/look.ts). NULL in a row from before: lib/assistants/look.ts. */
    look: jsonb("look").$type<import("@/lib/figure/look").FigureLook>(),
    tone: text("tone").notNull(),
    /** ~/.assistant/MEMORY.md: what its owner taught it, replaced whole. */
    memory: text("memory").notNull().default(""),
    /** The agent file it follows, `~/.len/agents/<agentType>.md` of its person (spec local
     *  2026-11-19-agentes-para-todos, §6.1). NULL in an assistant from before: it is the plain assistant. */
    agentType: text("agentType"),
    /** ~/.assistant/CUSTOMERS.md: what its customers may be told (same spec, §6.7). An agent with a file never puts its
     *  personal memory before a visitor: this goes instead. */
    customerNote: text("customerNote").notNull().default(""),
    /** When its file's first message went (same spec, §6.4): claimed once, so two tabs, or the web and the phone, don't
     *  both send it. NULL until then. */
    openedAt: timestamp("openedAt", { mode: "date" }),
    /** How its `ask_len` requests ended, until it hears them (lib/assistants/notices.ts). */
    notices: jsonb("notices").$type<AskLenNotice[]>().notNull().default([]),
    homeProjectId: text("homeProjectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** The morning summary (phase 4D, spec §6.9): off unless the owner turns it on. */
    morningSummary: boolean("morningSummary").notNull().default(false),
    /** The language it was turned on in: the summary's. */
    summaryLocale: text("summaryLocale"),
    /** The owner's local day (YYYY-MM-DD) of the last summary pass that claimed it: one a day. */
    lastSummaryOn: text("lastSummaryOn"),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("assistants_personId_slug_idx").on(t.personId, t.slug)],
);

/** Her old addresses (phase 4D, spec §6.8): renaming her moves /<locale>/assistant/<slug>, and the old slug redirects to
 *  the new one, as a renamed GitHub repository does — until a live slug of the same person takes it (the live one wins). */
export const assistantSlugAliases = pgTable(
  "assistantSlugAliases",
  {
    personId: text("personId").notNull(),
    slug: text("slug").notNull(),
    assistantId: text("assistantId").notNull().references(() => assistants.id, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.slug] })],
);

/** The projects an assistant serves: one assistant per project (the primary key). */
export const assistantProjects = pgTable("assistantProjects", {
  projectId: text("projectId").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  assistantId: text("assistantId").notNull().references(() => assistants.id, { onDelete: "cascade" }),
  connectedAt: timestamp("connectedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  /** «En mi página» (spec §4.4.5): the published page's bubble is the assistant. Baked at publish; read on every visit. */
  onPage: boolean("onPage").notNull().default(false),
  /** What it knows of the business: the PUBLISHED site's text, saved at every publish of a project she serves
   *  (lib/assistants/knowledge.ts; phase 4: not only the one whose bubble is hers). */
  knowledge: text("knowledge"),
  knowledgeAt: timestamp("knowledgeAt", { mode: "date", withTimezone: true }),
  /** The last publish that baked HER bubble on the page (phase 4): she answers visitors only through one. Forgotten when
   *  «En mi página» changes; what the project published stays. */
  bakedAt: timestamp("bakedAt", { mode: "date", withTimezone: true }),
  /** What the page's data shows ANYONE (the tables `anon` can read), saved at publish (phase 2B,
   *  lib/assistants/visitor/public-data.ts): what `read_public_data` may read. */
  publicData: jsonb("publicData").$type<PublicTable[]>(),
}, (t) => [index("assistantProjects_assistant_idx").on(t.assistantId)]);

/** THE PERSON'S OWN TELEGRAM BOT, one per assistant (lib/telegram): its token encrypted, who it listens to, and the codes
 *  waiting to be typed in OpenLen. Deleting the assistant deletes it. `npm run telegram:migrate`. */
export const assistantTelegram = pgTable("assistantTelegram", {
  assistantId: text("assistantId").primaryKey().references(() => assistants.id, { onDelete: "cascade" }),
  /** Telegram's id of the bot: one bot serves one assistant. */
  botId: text("botId").notNull().unique(),
  botUsername: text("botUsername").notNull(),
  /** lib/integrations/crypto.ts. */
  token: text("token").notNull(),
  /** The last part of the address Telegram calls, and the SHA-256 of the secret it must send. */
  hookKey: text("hookKey").notNull().unique(),
  hookSecretHash: text("hookSecretHash").notNull(),
  /** The language it was connected in: what the bot itself says. */
  locale: text("locale").notNull(),
  pending: jsonb("pending").$type<PendingPair[]>().notNull().default([]),
  /** The one person it answers, by their number on Telegram; NULL until a code is typed. */
  allowedId: text("allowedId"),
  allowedName: text("allowedName"),
  createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
});

/** What was written to the bot: kept until it is answered, so a restart loses nothing, and emptied then. */
export const assistantTelegramMessages = pgTable(
  "assistantTelegramMessages",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    assistantId: text("assistantId").notNull().references(() => assistantTelegram.assistantId, { onDelete: "cascade" }),
    /** Telegram's number for it: the same one twice is the same message. */
    updateId: bigint("updateId", { mode: "number" }).notNull(),
    chatId: text("chatId").notNull(),
    text: text("text").notNull(),
    file: jsonb("file").$type<TelegramFile>(),
    /** The chat row that answers it: messages written while a turn runs are answered together by the next one. */
    turnId: text("turnId"),
    /** On the first message of its turn: the answer, saved before it is sent, and how many pieces of it went. */
    reply: text("reply"),
    sentParts: integer("sentParts").notNull().default(0),
    doneAt: timestamp("doneAt", { mode: "date", withTimezone: true }),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("assistantTelegramMessages_update_uq").on(t.assistantId, t.updateId)],
);

/** THE BUSINESS'S WHATSAPP NUMBER, one per assistant (lib/whatsapp): it answers the customers who write to it, through an
 *  intermediary OpenLen pays. `numberId` NULL: the person hasn't finished connecting. `npm run whatsapp:migrate`. */
export const assistantWhatsapp = pgTable("assistantWhatsapp", {
  assistantId: text("assistantId").primaryKey().references(() => assistants.id, { onDelete: "cascade" }),
  /** The assistant's id at the intermediary. */
  customerId: text("customerId").notNull(),
  numberId: text("numberId").unique(),
  number: text("number"),
  /** The last part of the address it calls, and the secret it signs with (lib/integrations/crypto.ts). */
  hookKey: text("hookKey").notNull().unique(),
  hookSecret: text("hookSecret").notNull(),
  /** The language it was connected in: what its owner is told. */
  locale: text("locale").notNull(),
  connectedAt: timestamp("connectedAt", { mode: "date", withTimezone: true }),
  createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
});

/** One customer who writes to that number. What was said is their visit's (`assistantVisits`, by `visitorId`). */
export const assistantWhatsappChats = pgTable(
  "assistantWhatsappChats",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    assistantId: text("assistantId").notNull().references(() => assistantWhatsapp.assistantId, { onDelete: "cascade" }),
    /** `wa:…`: a page's visitor can't have an id like it. */
    visitorId: text("visitorId").notNull(),
    phone: text("phone"),
    userId: text("userId"),
    name: text("name"),
    /** WhatsApp lets a business write freely for 24 hours after it. */
    lastInboundAt: timestamp("lastInboundAt", { mode: "date", withTimezone: true }),
    /** When the owner last wrote there themself: the assistant stays quiet for a while. */
    ownerAt: timestamp("ownerAt", { mode: "date", withTimezone: true }),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("assistantWhatsappChats_visitor_uq").on(t.assistantId, t.visitorId)],
);

/** What was written there: kept until it is answered, so a restart loses nothing, and emptied then. */
export const assistantWhatsappMessages = pgTable(
  "assistantWhatsappMessages",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    chatId: text("chatId").notNull().references(() => assistantWhatsappChats.id, { onDelete: "cascade" }),
    /** WhatsApp's id of it: the same one twice is the same message. */
    waId: text("waId").notNull(),
    text: text("text").notNull(),
    audioId: text("audioId"),
    at: timestamp("at", { mode: "date", withTimezone: true }).notNull(),
    /** The first message of those answered together. */
    turnId: text("turnId"),
    /** On that first one: the answer, saved before it is sent, and how many pieces of it went. */
    reply: text("reply"),
    sentParts: integer("sentParts").notNull().default(0),
    doneAt: timestamp("doneAt", { mode: "date", withTimezone: true }),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("assistantWhatsappMessages_wa_uq").on(t.chatId, t.waId)],
);

/** The projects an agent STARTED with ask_len's `new_project` (spec local 2026-11-21-agente-sigue-su-proyecto): a link,
 *  not serving — it reads none of their files and isn't on their pages. Gone with the project or the agent. */
export const assistantStartedProjects = pgTable(
  "assistantStartedProjects",
  {
    assistantId: text("assistantId").notNull().references(() => assistants.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    startedAt: timestamp("startedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.assistantId, t.projectId] }), index("assistantStartedProjects_projectId_idx").on(t.projectId)],
);

/** THE MAILBOX between Len and the person's agents (spec local 2026-11-21-len-y-el-agente-conversan, §3): a message is
 *  written here before anything wakes, and is delivered only when a turn reads it. `projectId` is the project they talk
 *  about; `direction` says who it is for. Gone with the agent or the project (lib/assistants/messages/store.ts). */
export const agentLenMessages = pgTable(
  "agentLenMessages",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    assistantId: text("assistantId").notNull().references(() => assistants.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    direction: text("direction").$type<import("@/lib/assistants/messages/policy").MessageDirection>().notNull(),
    text: text("text").notNull(),
    /** The person's own words, when the sender's turn carried one: what lets Len do what they ask. */
    ownerWords: text("ownerWords"),
    status: text("status").$type<import("@/lib/assistants/messages/policy").MessageStatus>().notNull().default("pending"),
    /** Why it was kept without waking anyone: `cap`, `no_credits` or `agents_off`. */
    heldReason: text("heldReason").$type<import("@/lib/assistants/messages/policy").HeldReason>(),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    /** When it woke a turn; set while `delivering`. */
    deliveringAt: timestamp("deliveringAt", { mode: "date", withTimezone: true }),
    deliveredAt: timestamp("deliveredAt", { mode: "date", withTimezone: true }),
    /** The chat row of the turn that read it, once `delivered`. */
    readByRow: text("readByRow"),
    /** The chat (an `agentChats` id) the sender wrote from: the answer goes back there. */
    fromConversationId: text("fromConversationId"),
  },
  (t) => [index("agentLenMessages_pair_idx").on(t.assistantId, t.projectId, t.createdAt), index("agentLenMessages_status_idx").on(t.status)],
);

/** THE CROSS-SESSION CHAT MAILBOX (spec local 2026-12-09-paso-2b-chats-entre-sesiones, Paso 2b): messages between two
 *  independent `agentChats` of the same user (within one project or across projects they can edit). Written durably
 *  before any mid-turn steer or server wake; delivered only when read by the recipient chat's turn. */
export const chatPeerMessages = pgTable(
  "chatPeerMessages",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    fromProjectId: text("fromProjectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    toProjectId: text("toProjectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    fromChatId: text("fromChatId").notNull().references(() => agentChats.id, { onDelete: "cascade" }),
    toChatId: text("toChatId").notNull().references(() => agentChats.id, { onDelete: "cascade" }),
    /** The user who owns/initiated the sender turn: receiver co-membership is checked against this user. */
    senderUserId: text("senderUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    /** Optional short sender-side label for transcript cards (not shown as body). */
    summary: text("summary"),
    /** Verbatim words from the human in the sender chat when explicitly instructed; null otherwise. */
    ownerWords: text("ownerWords"),
    priority: text("priority").$type<import("@/lib/agent-chats/peer-messages/policy").PeerDeliveryPriority>().notNull().default("now"),
    /** Ordered list of chat IDs in this automated relay chain (loop/cycle guard). */
    hopChain: jsonb("hopChain").$type<string[]>().notNull().default([]),
    status: text("status").$type<import("@/lib/agent-chats/peer-messages/policy").PeerMessageStatus>().notNull().default("pending"),
    heldReason: text("heldReason").$type<import("@/lib/agent-chats/peer-messages/policy").PeerHeldReason>(),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    deliveringAt: timestamp("deliveringAt", { mode: "date", withTimezone: true }),
    deliveredAt: timestamp("deliveredAt", { mode: "date", withTimezone: true }),
    readByRow: text("readByRow"),
    /** A chat's own message, the assignment a child is opened with, or what a child did (`children/policy.ts`). */
    kind: text("kind").$type<import("@/lib/agent-chats/peer-messages/policy").PeerKind>().notNull().default("message"),
    /** A report that may wake the chat it is for; the others wait for its next turn. */
    wakes: boolean("wakes").notNull().default(false),
  },
  (t) => [
    index("chatPeerMessages_to_status_idx").on(t.toChatId, t.status, t.createdAt),
    index("chatPeerMessages_pair_idx").on(t.fromChatId, t.toChatId, t.createdAt),
    index("chatPeerMessages_status_idx").on(t.status),
    index("chatPeerMessages_readByRow_idx").on(t.readByRow),
  ],
);
export type ChatPeerMessageRow = typeof chatPeerMessages.$inferSelect;

/** THE CARD WHERE LEN PROPOSES A CHAT (spec local 2026-12-24-chats-hijos, §5.1): under the answer that offered it, for
 *  the person who read it. `npm run agent-chats:migrate`. */
export const chatProposals = pgTable(
  "chatProposals",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** The chat it was proposed in: the parent of the one it opens. */
    chatId: text("chatId").notNull().references(() => agentChats.id, { onDelete: "cascade" }),
    /** The chat row it is drawn under. */
    chatRowId: text("chatRowId").notNull(),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    message: text("message").notNull(),
    background: text("background").notNull(),
    model: text("model"),
    state: text("state").$type<"proposed" | "opened" | "dismissed" | "withdrawn">().notNull().default("proposed"),
    openedChatId: text("openedChatId"),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("chatProposals_chat_idx").on(t.chatId, t.createdAt)],
);
export type ChatProposalRow = typeof chatProposals.$inferSelect;

/** LEN'S ARTIFACTS (spec local 2026-11-22-artifacts-de-len, §2): a private page with a small database of its own that Len
 *  — or one of the person's agents — made in a PROJECT, from a folder under `/.artifacts/`, published as a VERSION
 *  (`releaseSha`, a `toolReleases` row by convention — no foreign key: that table belongs to `tools:migrate`) and served on
 *  its own private labels, one for the web and one for the phone. Its maker is Len (`assistantId` null) or an agent; its
 *  person is the project's owner, the only one who sees it. Deleting the project, the agent or the person deletes its
 *  artifacts and their data. Created by `npm run assistants:migrate`. */
export const lenArtifacts = pgTable(
  "lenArtifacts",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** The project's owner: the only person who sees, opens, writes to and removes it. */
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Who made it: null is Len, otherwise the agent. Only its maker publishes it again. */
    assistantId: text("assistantId").references(() => assistants.id, { onDelete: "cascade" }),
    /** Its folder's last name (`/.artifacts/…/<slug>`): what the model calls it. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    folder: text("folder").notNull(),
    releaseSha: text("releaseSha").notNull(),
    /** The web's private label; fixed for the row's life. */
    hostLabel: text("hostLabel").notNull(),
    /** The phone's own private label (framed only by the phone app); null until it has one. */
    phoneHostLabel: text("phoneHostLabel"),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    /** The last write to its data BY THE PERSON (its own screen): what its maker is told changed. */
    dataChangedAt: timestamp("dataChangedAt", { mode: "date", withTimezone: true }),
    /** The last time its maker read or wrote its data. */
    makerSeenAt: timestamp("makerSeenAt", { mode: "date", withTimezone: true }),
  },
  (t) => [
    // Its folder in its project is its identity across republishes (the unique index also serves the project's lookups).
    uniqueIndex("lenArtifacts_project_folder_idx").on(t.projectId, t.folder),
    // Per-maker slug uniqueness within a project: renaming an assistant moves its folder while preserving its row & data.
    uniqueIndex("lenArtifacts_project_len_slug_idx").on(t.projectId, t.slug).where(sqlOp`${t.assistantId} is null`),
    uniqueIndex("lenArtifacts_project_assistant_slug_idx")
      .on(t.projectId, t.assistantId, t.slug)
      .where(sqlOp`${t.assistantId} is not null`),
    uniqueIndex("lenArtifacts_hostLabel_idx").on(t.hostLabel),
    uniqueIndex("lenArtifacts_phoneHostLabel_idx").on(t.phoneHostLabel),
    index("lenArtifacts_personId_idx").on(t.personId),
    // Deleting an agent cascades here, and an agent's place lists its own: the index keeps both from reading the table.
    index("lenArtifacts_assistantId_idx").on(t.assistantId),
  ],
);

/** The small database a tool shares with its agent: JSON documents in collections (`collection/docId`), per tool.
 *  `bytes` is the UTF-8 length of the document's JSON, kept so the caps are checked without reading the documents. */
export const lenArtifactDocs = pgTable(
  "lenArtifactDocs",
  {
    toolId: text("toolId").notNull().references(() => lenArtifacts.id, { onDelete: "cascade" }),
    collection: text("collection").notNull(),
    docId: text("docId").notNull(),
    data: jsonb("data").$type<unknown>().notNull(),
    bytes: integer("bytes").notNull(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedBy: text("updatedBy").$type<"agent" | "person">().notNull(),
  },
  (t) => [primaryKey({ columns: [t.toolId, t.collection, t.docId] })],
);

/** A table or view of a project's production base that `anon` can read, with its columns. */
export interface PublicTable {
  name: string;
  columns: { name: string; type: string }[];
}

/** One line of a visitor's conversation, as its owner reads it. */
export interface AssistantVisitLine {
  role: "visitor" | "assistant";
  /** The business's side, written by its owner and not by the assistant (WhatsApp). */
  by?: "owner";
  text: string;
  at: string;
  /** Her visuals in that answer, as the visitor saw them (phase 2B). */
  visuals?: { title: string | null; code: string }[];
}

/** A visitor's conversation with the person's own assistant (spec §6.5, §6.6): one per (assistant, project, visitor's
 *  anonymous id). Visitors' data: never in the box (invariant 5), only its person reads it. Kept 90 days from its last
 *  message (lib/assistants/visitor/store.ts). */
export const assistantVisits = pgTable(
  "assistantVisits",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    assistantId: text("assistantId").notNull().references(() => assistants.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    visitorId: text("visitorId").notNull(),
    startedAt: timestamp("startedAt", { mode: "date", withTimezone: true }).notNull(),
    lastAt: timestamp("lastAt", { mode: "date", withTimezone: true }).notNull(),
    messageCount: integer("messageCount").notNull().default(0),
    centicredits: integer("centicredits").notNull().default(0),
    handedOff: boolean("handedOff").notNull().default(false),
    /** What the model saw, trimmed to its last messages (lib/assistants/visitor/turn.ts). */
    transcript: jsonb("transcript").$type<unknown[]>().notNull().default([]),
    lines: jsonb("lines").$type<AssistantVisitLine[]>().notNull().default([]),
    /** When her owner last saw this conversation in her Conversaciones (phase 4E), as the page's inbox marks read:
     *  the visitor's lines after it are unread. Null = never seen. Only the owner's seeing sets it, never a tool. */
    readAt: timestamp("readAt", { mode: "date", withTimezone: true }),
  },
  (t) => [
    uniqueIndex("assistantVisits_who_idx").on(t.assistantId, t.projectId, t.visitorId),
    index("assistantVisits_assistant_last_idx").on(t.assistantId, t.lastAt),
  ],
);

/** What an account's visitors spent with its assistants in a month (spec §4.7), like `appAiSpend`. */
export const assistantVisitorMonths = pgTable(
  "assistantVisitorMonths",
  {
    userId: text("userId").notNull(),
    /** "YYYY-MM", UTC. */
    month: text("month").notNull(),
    centicredits: integer("centicredits").notNull().default(0),
    messages: integer("messages").notNull().default(0),
    /** The «she fell asleep» notices already given this month: "cap", "credits". */
    asleepAlerts: jsonb("asleepAlerts").$type<string[]>().notNull().default([]),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month] })],
);

/** What visitors asked for, joined (spec local 2026-11-06-asistente-propio, §4.3): «5 clientes preguntaron por envíos».
 *  Only its person sees it, and only their press turns it into a Len turn (lib/assistants/requests/). */
export const assistantRequestCards = pgTable(
  "assistantRequestCards",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    assistantId: text("assistantId").notNull().references(() => assistants.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** What they wanted, without names, in the page's language. Written by the grouping turn: visitors' data. */
    title: text("title").notNull(),
    locale: text("locale").notNull(),
    status: text("status").$type<"pending" | "accepted" | "dismissed">().notNull().default("pending"),
    /** How many different visitors asked. */
    visitors: integer("visitors").notNull().default(0),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull(),
    /** The last time a request joined it. */
    lastAt: timestamp("lastAt", { mode: "date", withTimezone: true }).notNull(),
    decidedAt: timestamp("decidedAt", { mode: "date", withTimezone: true }),
    decidedBy: text("decidedBy"),
    /** The chat row of the Len turn «Que Len lo haga» launched. */
    acceptedRowId: text("acceptedRowId"),
    /** Why that turn couldn't start; the card waits again. */
    failure: text("failure"),
    /** When its owner was last told about it (push and email): a pair's notices are capped per day. */
    notifiedAt: timestamp("notifiedAt", { mode: "date", withTimezone: true }),
  },
  (t) => [index("assistantRequestCards_assistant_project_status_idx").on(t.assistantId, t.projectId, t.status)],
);

/** One thing a visitor wanted and she couldn't do (`note_request`), until a grouping puts it on a card or discards it.
 *  Visitors' data: never in the box (invariant 5), kept 90 days (spec §6.5). */
export const assistantRequests = pgTable(
  "assistantRequests",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    assistantId: text("assistantId").notNull().references(() => assistants.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    visitorId: text("visitorId").notNull(),
    text: text("text").notNull(),
    locale: text("locale").notNull(),
    at: timestamp("at", { mode: "date", withTimezone: true }).notNull(),
    cardId: text("cardId").references(() => assistantRequestCards.id, { onDelete: "set null" }),
    /** Groupings that didn't place it. */
    attempts: integer("attempts").notNull().default(0),
    /** Its pair steps aside until then (an asleep owner, a failed grouping): the pass takes others meanwhile. */
    groupAfter: timestamp("groupAfter", { mode: "date", withTimezone: true }),
    discardedAt: timestamp("discardedAt", { mode: "date", withTimezone: true }),
  },
  (t) => [
    index("assistantRequests_waiting_idx").on(t.assistantId, t.projectId).where(sqlOp`"cardId" is null and "discardedAt" is null`),
    index("assistantRequests_card_idx").on(t.cardId),
    index("assistantRequests_assistant_at_idx").on(t.assistantId, t.at),
  ],
);

/** Las menciones del CHAT sin ver (el punto del carril), con la forma de `codeMentions`. */
export const projectChatMentions = pgTable(
  "projectChatMentions",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    mensajeId: text("mensajeId").notNull().references(() => projectChatMessages.id, { onDelete: "cascade" }),
    userId: text("userId").notNull(),
    vistaAt: timestamp("vistaAt", { mode: "date" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("projectChatMentions_user_idx").on(t.userId, t.projectId)],
);

// ─── Broadcast module — email your audience (members-only, v1) ──────────────
// Applied in prod via `npm run broadcast:migrate`. Shares the members monthly
// email budget (lib/broadcast/limits.ts). The recipient snapshot is taken at
// SEND time so deleting a member later never erases who actually received a
// past send (GDPR data-subject + audit). Unsubscribe needs NO token table —
// it's a stateless HMAC of (projectId, memberId), durable + derivable (the
// opposite of the single-use random login tokens).

export const broadcasts = pgTable(
  "broadcasts",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    body: text("body").notNull(), // markdown source
    status: text("status")
      .$type<"draft" | "sending" | "sent" | "failed">()
      .notNull()
      .default("draft"),
    audienceCount: integer("audienceCount"), // resolved at send start
    sentCount: integer("sentCount"), // accepted by Resend
    failedCount: integer("failedCount"),
    failureReason: text("failureReason"),
    sentAt: timestamp("sentAt", { mode: "date" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("broadcasts_projectId_createdAt_idx").on(
      table.projectId,
      table.createdAt,
    ),
  ],
);

// Snapshot of who a sent broadcast targeted. memberId carries NO FK on
// purpose (must survive member deletion, like memberAuthEvents.memberId).
export const broadcastRecipients = pgTable(
  "broadcastRecipients",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    broadcastId: text("broadcastId")
      .notNull()
      .references(() => broadcasts.id, { onDelete: "cascade" }),
    memberId: text("memberId"), // snapshot, no FK
    email: text("email").notNull(), // normalized lowercase
    status: text("status").$type<"accepted" | "failed">().notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("broadcastRecipients_broadcastId_idx").on(table.broadcastId),
  ],
);

// Per-project suppression list. v1: reason 'unsubscribed' only; phase 2 adds
// 'bounced'/'complained' from a Resend webhook (the enum already fits, so no
// later migration). Enforced at audience-resolution time.
// Project email (spec local 2026-10-22-email-integration, §6.7) is that phase 2:
// lib/project-email/store-pg.ts reads and writes it; scripts/email-migrate.ts
// creates it, in this same shape, where it doesn't exist.
export const emailSuppressions = pgTable(
  "emailSuppressions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    email: text("email").notNull(), // normalized lowercase
    reason: text("reason")
      .$type<"unsubscribed" | "bounced" | "complained">()
      .notNull()
      .default("unsubscribed"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("emailSuppressions_projectId_email_uq").on(
      table.projectId,
      table.email,
    ),
  ],
);

// ─── Comments module — members-only commenting on published pages ───────────
// Applied via `npm run comments:migrate`. memberId/authorName/authorEmail are
// SNAPSHOTS (no FK, like broadcastRecipients) so a comment survives member
// deletion for audit, while ban-member (deleting the siteMembers row) still
// stops future posts. body is plain text — escaped on render, NEVER HTML.
// parentId (1-level replies) ships now but is UI-deferred (no later migration).
export const siteComments = pgTable(
  "siteComments",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // Site page the comment lives on. null = home. Same slug shape as SitePage.
    page: text("page"),
    memberId: text("memberId"), // snapshot, no FK
    authorName: text("authorName"),
    authorEmail: text("authorEmail"), // normalized; never rendered publicly
    body: text("body").notNull(),
    parentId: text("parentId"), // 1-level replies, UI-deferred
    status: text("status")
      .$type<"visible" | "hidden">()
      .notNull()
      .default("hidden"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("siteComments_projectId_page_createdAt_idx").on(
      table.projectId,
      table.page,
      table.createdAt,
    ),
    index("siteComments_projectId_status_idx").on(table.projectId, table.status),
  ],
);

// ─── Bookings module — appointment scheduling on published pages ────────────
// Applied via `npm run bookings:migrate`. Two-table core + an audit log.
//
// bookableServices holds the per-service rules AND its weekly availability +
// date exceptions as JSONB on the row (read as a unit by the availability
// engine — no relational split). weeklyHours: Record<"0".."6", DayRange[]>,
// exceptions: BookingException[] (see lib/bookings/availability.ts).
//
// PAYMENTS ARE OUT OF SCOPE: priceDisplay is an informational STRING only —
// OpenLen never charges for a booking (see BookingsSettings).
export const bookableServices = pgTable(
  "bookableServices",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    durationMin: integer("durationMin").notNull(),
    slotIncrementMin: integer("slotIncrementMin").notNull().default(0), // 0 → use duration
    bufferBeforeMin: integer("bufferBeforeMin").notNull().default(0),
    bufferAfterMin: integer("bufferAfterMin").notNull().default(0),
    minLeadTimeMin: integer("minLeadTimeMin").notNull().default(0),
    maxDaysAhead: integer("maxDaysAhead").notNull().default(30),
    creatorTz: text("creatorTz").notNull(),
    weeklyHours: jsonb("weeklyHours").notNull().default({}),
    exceptions: jsonb("exceptions").notNull().default([]),
    // Seats per slot. v1 is ALWAYS 1 (not a writable input). Seat allocation is
    // NOT built: a real capacity-N must derive a unique seatNo per booking and
    // count overlapping live rows against capacity — NEVER count-then-insert,
    // which reintroduces the soft-cap TOCTOU the slot guard exists to prevent.
    capacity: integer("capacity").notNull().default(1),
    priceDisplay: text("priceDisplay"), // informational TEXT only — never charged
    locationText: text("locationText"), // address / video-call note shown to the visitor
    status: text("status")
      .$type<"active" | "archived">()
      .notNull()
      .default("active"),
    sortOrder: integer("sortOrder").notNull().default(0),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("bookableServices_projectId_idx").on(table.projectId, table.status),
  ],
);

// One appointment. id is CLIENT-GENERATED (idempotency key = .ics UID stem),
// so a retried POST can't double-book. memberId/guest* are SNAPSHOTS (no FK)
// so the booking survives member deletion. creatorTz/visitorTz are snapshots
// of the zones at booking time (rules can change later). The no-double-booking
// guard is the partial unique index below — see lib/bookings/store.ts.
export const bookings = pgTable(
  "bookings",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    serviceId: text("serviceId")
      .notNull()
      .references(() => bookableServices.id, { onDelete: "cascade" }),
    startUtc: timestamp("startUtc", { mode: "date", withTimezone: true }).notNull(),
    endUtc: timestamp("endUtc", { mode: "date", withTimezone: true }).notNull(),
    seatNo: integer("seatNo").notNull().default(0),
    status: text("status")
      .$type<"pending" | "confirmed" | "cancelled" | "completed" | "no_show">()
      .notNull()
      .default("pending"),
    memberId: text("memberId"), // snapshot, no FK
    guestName: text("guestName"),
    guestEmail: text("guestEmail"), // normalized
    note: text("note"), // visitor's message to the creator
    creatorTz: text("creatorTz").notNull(), // snapshot
    visitorTz: text("visitorTz"), // snapshot of the visitor's zone
    rescheduledFromId: text("rescheduledFromId"),
    rescheduledToId: text("rescheduledToId"),
    reminderStage: integer("reminderStage").notNull().default(0), // high-water: 0 none,1 sent
    icsSequence: integer("icsSequence").notNull().default(0), // ++ on reschedule/cancel
    cancelledAt: timestamp("cancelledAt", { mode: "date", withTimezone: true }),
    // Session visitor id (lib/analytics/cid.ts) — joins this booking back to its
    // view for the Insights funnel's "booked" stage. Null when JS/storage was
    // unavailable at booking time.
    cid: text("cid"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    // THE GUARD (exact-instant): at most one live booking per (service, instant,
    // seat). cancelled / completed / no_show rows drop out → the slot frees.
    // A SECOND, overlap-aware guard lives only in bookings-migrate.ts (Drizzle
    // can't express it): a GiST EXCLUDE constraint `bookings_slot_excl` over
    // tstzrange(startUtc,endUtc) per (serviceId,seatNo) WHERE status live —
    // forbids overlapping ranges when slotIncrementMin < durationMin. Both are
    // swallowed by claimBookingSlot's onConflictDoNothing (no target) → slot_taken.
    uniqueIndex("bookings_slot_uq")
      .on(table.serviceId, table.startUtc, table.seatNo)
      .where(sqlOp`status in ('confirmed','pending')`),
    index("bookings_projectId_startUtc_idx").on(table.projectId, table.startUtc),
    index("bookings_serviceId_startUtc_idx").on(table.serviceId, table.startUtc),
    // Reminder/retention sweeps scan live bookings by start time.
    index("bookings_status_startUtc_idx").on(table.status, table.startUtc),
  ],
);

// Append-only audit of everything that happened to a booking. bookingId is a
// snapshot (no FK) so the trail survives a retention sweep of the booking row.
export const bookingEvents = pgTable(
  "bookingEvents",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    bookingId: text("bookingId").notNull(), // snapshot, no FK
    type: text("type").notNull(), // created|confirmed|cancelled|rescheduled|reminded|completed|no_show
    actor: text("actor").notNull(), // visitor|owner|system
    detail: jsonb("detail"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("bookingEvents_bookingId_idx").on(table.bookingId, table.createdAt),
  ],
);

// ⚰️ AQUÍ VIVÍAN `collections` y `collectionItems`.
//
// El módulo murió el 2026-08-29: lo que hacía —un catálogo que el dueño
// mantiene y que se hornea como HTML estático al publicar— lo pasó a hacer un
// almacén declarado en la propia página (`pageData` + `data-ol-stores`, a su vez
// retirados el 2026-10-04: hoy es el backend de Supabase de la página).
//
// 🔴 LAS TABLAS DE POSTGRES NO SE BORRAN CON ESTO. Quitarlas del esquema hace
// que el código deje de saber que existen; borrar los datos de alguien es otra
// decisión, con otro riesgo, y se toma cuando el código lleve semanas fuera.
// En producción son 70 filas en 4 proyectos (medido el 2026-08-29), y el
// cuarto ni siquiera está publicado.

// External-deploy OAuth connections — one row per (user, provider). The token
// is an ACCOUNT-level credential (connect once, deploy any project), so it
// lives at user grain, not per-project. Powers the Deploy-dropdown "Deploy to
// Vercel" / "Push to GitHub" export targets. The deploy RESULT (which repo /
// project, the live URL) is per-project — see `projectDeployments` below.
//
// accessToken is stored ENCRYPTED (aes-256-gcm via lib/integrations/crypto.ts).
// Both providers issue long-lived tokens (GitHub OAuth-App tokens don't expire;
// Vercel connectable-integration tokens are long-lived), so `refreshToken` is
// reserved for a future token-rotating flow but unused today.
export const userConnections = pgTable(
  "userConnections",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // 'vercel' | 'github'
    // Encrypted at rest. Never returned to the client.
    accessToken: text("accessToken").notNull(),
    refreshToken: text("refreshToken"), // reserved; unused (long-lived tokens)
    // Display label for the connected account: GitHub login, or Vercel
    // user/team name. Surfaced as "Connected as …" in the deploy modal.
    accountLabel: text("accountLabel"),
    // Vercel team id when the integration was installed on a team (null =
    // personal account). Passed as ?teamId= on deploy. Always null for GitHub.
    teamId: text("teamId"),
    scope: text("scope"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("userConnections_userId_provider_idx").on(
      table.userId,
      table.provider,
    ),
  ],
);

// OpenLen's GitHub App (spec local 2026-10-28-ficheros-al-nivel-de-claude-code, §9): the installations a person
// connected — their account, or an organization of theirs. No token: the server asks GitHub for one per request.
// SQL in scripts/git-migrate.ts.
export const githubAppInstallations = pgTable(
  "githubAppInstallations",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    installationId: bigint("installationId", { mode: "number" }).notNull(),
    accountLogin: text("accountLogin").notNull(),
    accountType: text("accountType").$type<"User" | "Organization">().notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.installationId] })],
);

// Per-project external-deploy result — one row per (project, provider). Tracks
// where this project was last pushed (repo / Vercel project name), its live
// URL, and a content hash for drift detection ("Re-deploy" vs "up to date").
// Mirrors the projects.publishedReleaseSha drift mechanism for openlen.com.
export const projectDeployments = pgTable(
  "projectDeployments",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // 'vercel' | 'github'
    // User-editable target name: the GitHub repo name or the Vercel project
    // name. Appears in the public URL (owner.github.io/<remoteName>,
    // <remoteName>-*.vercel.app). Re-deploying with the same name updates it.
    remoteName: text("remoteName").notNull(),
    liveUrl: text("liveUrl"),
    lastDeployedAt: timestamp("lastDeployedAt", { mode: "date" }),
    // First 12 chars of sha256(optimized export HTML) at last deploy — drift
    // detection vs the project's current optimized HTML.
    lastDeploySha: text("lastDeploySha"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("projectDeployments_projectId_provider_idx").on(
      table.projectId,
      table.provider,
    ),
  ],
);

// ─────────────────────────────────────────────────────────────────────────────
// Per-project translation cache (Speak Every Language).
//
// One row per (project, locale): a per-string cache keyed by sha1-16 of the
// SOURCE text, so a republish only sends strings that actually changed to
// Gemini. Rewritten on every publish with exactly the current page's
// strings — stale entries prune themselves. Apply DDL via
// `npm run localize:migrate`.
// ─────────────────────────────────────────────────────────────────────────────

export const projectTranslations = pgTable(
  "projectTranslations",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    /** sha1-16(source text) → translated text. */
    entries: jsonb("entries").$type<Record<string, string>>().notNull(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("projectTranslations_projectId_locale_idx").on(
      table.projectId,
      table.locale,
    ),
  ],
);

// ─────────────────────────────────────────────────────────────────────────────
// Flight reports — post-publish Lighthouse lab measurements (Born-100 F4).
//
// One row per (project, release sha), written fire-and-forget by
// lib/publish/flight-check.ts after the symlink flip. Scores are 0-100
// category scores; metric columns are the raw Lighthouse numericValues
// (ms / unitless CLS / bytes). Nullable because a category or audit can
// individually error without sinking the whole report. Apply DDL via
// `npm run flight:migrate` (db:push is blocked by unrelated drift).
// ─────────────────────────────────────────────────────────────────────────────

export const flightReports = pgTable(
  "flightReports",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    subdomain: text("subdomain").notNull(),
    releaseSha: text("releaseSha").notNull(),
    perfScore: integer("perfScore"),
    a11yScore: integer("a11yScore"),
    bpScore: integer("bpScore"),
    seoScore: integer("seoScore"),
    lcpMs: integer("lcpMs"),
    cls: real("cls"),
    tbtMs: integer("tbtMs"),
    fcpMs: integer("fcpMs"),
    speedIndexMs: integer("speedIndexMs"),
    totalBytes: integer("totalBytes"),
    requestCount: integer("requestCount"),
    // Top Lighthouse opportunities, pre-digested for future fix-it UI.
    details: jsonb("details").$type<{
      opportunities: Array<{ id: string; title: string; savingsMs: number | null }>;
    }>(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("flightReports_projectId_createdAt_idx").on(
      table.projectId,
      table.createdAt,
    ),
    uniqueIndex("flightReports_projectId_releaseSha_idx").on(
      table.projectId,
      table.releaseSha,
    ),
  ],
);

// ─── Web Push notifications — subscriptions, preferences, deliveries, jobs ───
// Applied via `npm run notifications:migrate`. Four tables:
//   pushSubscriptions    — one row per browser endpoint per user
//   notificationPreferences — per-user channel opt-ins + quiet hours
//   notificationDeliveries  — append-only audit of every send attempt
//   notificationJobs     — lightweight poll queue (no pg-boss/Redis)
// The partial unique index on notificationJobs is load-bearing for dedup:
// only one pending job per dedupeKey can exist at a time.

export const pushSubscriptions = pgTable("pushSubscriptions", {
  endpoint: text("endpoint").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("userAgent"),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  lastUsedAt: timestamp("lastUsedAt", { mode: "date" }),
}, (t) => [index("pushSubscriptions_userId_idx").on(t.userId)]);

export const notificationPreferences = pgTable("notificationPreferences", {
  userId: text("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  webPushEnabled: boolean("webPushEnabled").notNull().default(true),
  emailEnabled: boolean("emailEnabled").notNull().default(true),
  quietFrom: text("quietFrom"), quietUntil: text("quietUntil"),
  timezone: text("timezone").notNull().default("America/Lima"),
  updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
});

export const notificationDeliveries = pgTable("notificationDeliveries", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("userId").notNull(),
  channel: text("channel").notNull(),
  status: text("status").$type<"sent" | "failed" | "skipped" | "dlq">().notNull(),
  eventType: text("eventType").notNull(),
  conversationId: text("conversationId"),
  detail: text("detail"),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("notificationDeliveries_userId_createdAt_idx").on(t.userId, t.createdAt)]);

export const notificationJobs = pgTable("notificationJobs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  dedupeKey: text("dedupeKey"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  status: text("status").$type<"pending" | "done" | "dead">().notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  runAfter: timestamp("runAfter", { mode: "date" }).notNull().defaultNow(),
  lastError: text("lastError"),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
}, (t) => [
  index("notificationJobs_status_runAfter_idx").on(t.status, t.runAfter),
  // Keep the queue's ON CONFLICT target in sync with notifications-migrate.ts.
  uniqueIndex("notificationJobs_dedupe_pending_uq")
    .on(t.dedupeKey)
    .where(sqlOp`status = 'pending' AND "dedupeKey" IS NOT NULL`),
]);

// Reactive moderation for the community feed. A visitor reports a public page →
// one row here → admin reviews at /admin/reports and may set the project's
// visibility to 'hidden'. Privacy-first: no raw IP, only a salted UA hash
// (same posture as pageEvents).
export const pageReports = pgTable(
  "pageReports",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(), // 'spam' | 'adult' | 'phishing' | 'other'
    note: text("note"),
    reporterUaHash: text("reporterUaHash"),
    status: text("status").notNull().default("open"), // 'open'|'actioned'|'dismissed'
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("pageReports_status_createdAt_idx").on(t.status, t.createdAt)],
);

// Redacted Visual Engine pilot ledger. These rows are operational evidence,
// not project records: they intentionally have no user/project linkage or
// text/blob columns for briefs, HTML, prompts, responses, or provider errors.
export const visualEnginePilotBudgets = pgTable(
  "visualEnginePilotBudgets",
  {
    phase: text("phase").primaryKey(),
    limit: integer("limit").notNull(),
    used: integer("used").notNull().default(0),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "visualEnginePilotBudgets_nonnegative",
      sqlOp`${table.limit} >= 0 AND ${table.used} >= 0 AND ${table.used} <= ${table.limit}`,
    ),
  ],
);

export const visualEnginePilotRuns = pgTable(
  "visualEnginePilotRuns",
  {
    id: text("id").primaryKey(),
    phase: text("phase").notNull(),
    ordinal: integer("ordinal").notNull(),
    mode: text("mode").notNull(),
    route: text("route").notNull(),
    templateId: text("templateId").notNull(),
    status: text("status").notNull(),
    reasonCode: text("reasonCode"),
    promptVersion: text("promptVersion"),
    contractVersion: text("contractVersion"),
    policyVersion: text("policyVersion"),
    taxonomyVersion: text("taxonomyVersion"),
    modelVersion: text("modelVersion"),
    rateCardVersion: text("rateCardVersion"),
    inputTokens: integer("inputTokens"),
    outputTokens: integer("outputTokens"),
    thinkingTokens: integer("thinkingTokens"),
    cachedTokens: integer("cachedTokens"),
    productionEquivalentCostMicromxn: integer("productionEquivalentCostMicromxn"),
    observedPilotCostMicromxn: integer("observedPilotCostMicromxn"),
    durationMs: integer("durationMs"),
    criticVisualQualityScore: integer("criticVisualQualityScore"),
    criticBriefAdherenceScore: integer("criticBriefAdherenceScore"),
    criticFallback: boolean("criticFallback"),
    structuralFingerprintBefore: text("structuralFingerprintBefore"),
    structuralFingerprintAfter: text("structuralFingerprintAfter"),
    candidatePersisted: boolean("candidatePersisted").notNull().default(false),
    structuralInvariantPassed: boolean("structuralInvariantPassed"),
    comparisonVerdict: text("comparisonVerdict"),
    acceptedForbiddenSignalCount: integer("acceptedForbiddenSignalCount"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    completedAt: timestamp("completedAt", { mode: "date" }),
  },
  (table) => [
    unique("visualEnginePilotRuns_phase_ordinal_unique").on(table.phase, table.ordinal),
    index("visualEnginePilotRuns_phase_status_idx").on(table.phase, table.status),
    index("visualEnginePilotRuns_createdAt_idx").on(table.createdAt),
  ],
);

// ⚰️ AQUÍ VIVÍA `pageData`: los documentos de los almacenes `data-ol-stores`
// (Datos libres, 2026-08-29). Se retiraron el 2026-10-04 con los almacenes: los
// datos de una página van a su backend de Supabase (lib/backend).
//
// 🔴 LA TABLA DE POSTGRES NO SE BORRA CON ESTO, como con las colecciones de
// arriba. En producción tenía 0 filas (medido el 2026-10-04); tirarla es una
// migración aparte, con su OK.

// Los EVENTOS DE USO de la app (lib/uso/): en qué paso de Crear se queda cada
// usuario. No es la analítica de las páginas publicadas (`pageEvents`), que
// mide a sus VISITANTES; ésta mide a quien usa OpenLen, y por eso lleva su id.
//
// Qué NO entra, por construcción: ningún texto del usuario. `data` sólo recibe
// lo que valida el catálogo cerrado de `lib/uso/catalogo.ts`, que no admite
// texto libre. Se borra a los 90 días, en el mismo cron que la analítica en
// bruto (`scripts/analytics/rollup-daily.ts`).
export const usageEvents = pgTable(
  "usageEvents",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Un nombre de `EVENTOS` en lib/uso/catalogo.ts. */
    name: text("name").notNull(),
    /** Una por carga de página en el navegador; NULL en los del servidor. */
    sessionId: text("sessionId"),
    data: jsonb("data").notNull().default(sqlOp`'{}'::jsonb`),
    ts: timestamp("ts", { mode: "date", precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    index("usageEvents_name_ts_idx").on(table.name, table.ts),
    index("usageEvents_user_ts_idx").on(table.userId, table.ts),
  ],
);

// La app del teléfono (docs/superpowers/specs/2026-10-01-len-movil-pieza-1-design.md).
// Se guarda la HUELLA del código y de la llave, nunca el secreto.
export const movilCodigos = pgTable("movilCodigos", {
  huella: text("huella").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  estado: text("estado").notNull(),
  creadoEn: timestamp("creadoEn", { mode: "date" }).notNull().defaultNow(),
  usadoEn: timestamp("usadoEn", { mode: "date" }),
});

export const movilLlaves = pgTable("movilLlaves", {
  huella: text("huella").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  nombre: text("nombre"),
  creadoEn: timestamp("creadoEn", { mode: "date" }).notNull().defaultNow(),
  ultimoUso: timestamp("ultimoUso", { mode: "date" }),
}, (t) => [index("movilLlaves_userId_idx").on(t.userId), uniqueIndex("movilLlaves_huella_userId_uidx").on(t.huella, t.userId)]);

// Token FCM por llave del teléfono: revocar la llave borra también su aviso.
export const movilAvisos = pgTable("movilAvisos", {
  llaveHuella: text("llaveHuella").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  actualizadoEn: timestamp("actualizadoEn", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("movilAvisos_userId_idx").on(t.userId), foreignKey({ name: "movilAvisos_llave_usuario_fk", columns: [t.llaveHuella, t.userId], foreignColumns: [movilLlaves.huella, movilLlaves.userId] }).onDelete("cascade")]);

// LOS TOKENS DEL SERVIDOR MCP (plans/mcp-de-openlen): los personales (`olp_`,
// creados por la persona) y, desde la Parte 3, los de acceso OAuth (`ola_`).
// Sólo la HUELLA (SHA-256): quien lea la base no puede entrar con ellos.
export const mcpTokens = pgTable("mcpTokens", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  hash: text("hash").notNull(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().$type<"personal" | "oauth">(),
  name: text("name").notNull(),
  scopes: jsonb("scopes").notNull().$type<string[]>().default([]),
  /** Acotado a UN proyecto, o null = todos los que la persona puede abrir. */
  projectId: text("projectId").references(() => projects.id, { onDelete: "cascade" }),
  /** El cliente OAuth que lo pidió (Parte 3); null en los personales. */
  clientId: text("clientId"),
  /** La FAMILIA de un token OAuth (Parte 3): la conexión. Estable al refrescar;
   *  con ella se revoca todo de una vez. null en los personales. */
  familyId: text("familyId"),
  expiresAt: timestamp("expiresAt", { mode: "date" }),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  lastUsedAt: timestamp("lastUsedAt", { mode: "date" }),
  revokedAt: timestamp("revokedAt", { mode: "date" }),
}, (t) => [
  uniqueIndex("mcpTokens_hash_uq").on(t.hash),
  index("mcpTokens_userId_idx").on(t.userId),
  index("mcpTokens_familyId_idx").on(t.familyId),
]);

// LO QUE HIZO CADA CONEXIÓN MCP, para la página de «Aplicaciones conectadas»
// (Parte 4). Sin argumentos ni texto: sólo herramienta, proyecto, resultado y
// tiempo (el directorio de Anthropic prohíbe guardar la conversación).
export const mcpAudit = pgTable("mcpAudit", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenId: text("tokenId").notNull(),
  tool: text("tool").notNull(),
  projectId: text("projectId"),
  ok: boolean("ok").notNull(),
  errorCode: text("errorCode"),
  durationMs: integer("durationMs").notNull(),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
}, (t) => [index("mcpAudit_userId_createdAt_idx").on(t.userId, t.createdAt)]);

// LAS APROBACIONES DEL MCP (plans/mcp-de-openlen, Parte 2): publicar o
// despublicar desde un agente de fuera pide el OK de la persona en openlen.com,
// al estilo de Stripe. Caducan a las 24 h y valen una vez.
export const mcpApprovals = pgTable("mcpApprovals", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenId: text("tokenId").notNull(),
  projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  action: text("action").notNull().$type<"publish" | "unpublish">(),
  subdomain: text("subdomain"),
  status: text("status").notNull().$type<"pending" | "approved" | "denied" | "used">().default("pending"),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  expiresAt: timestamp("expiresAt", { mode: "date" }).notNull(),
  decidedAt: timestamp("decidedAt", { mode: "date" }),
  usedAt: timestamp("usedAt", { mode: "date" }),
}, (t) => [
  index("mcpApprovals_userId_idx").on(t.userId),
  index("mcpApprovals_trust_idx").on(t.tokenId, t.projectId, t.action, t.subdomain, t.status),
]);

// LOS CLIENTES OAUTH DEL MCP (Parte 3): los registrados por DCR (`olc_…`) y los
// CIMD (el id ES la URL de su documento, guardado 24 h).
export const mcpOauthClients = pgTable("mcpOauthClients", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull().$type<"dcr" | "cimd">(),
  name: text("name").notNull(),
  redirectUris: jsonb("redirectUris").notNull().$type<string[]>(),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  fetchedAt: timestamp("fetchedAt", { mode: "date" }),
  lastUsedAt: timestamp("lastUsedAt", { mode: "date" }),
});

// UNA PETICIÓN DE AUTORIZACIÓN: la valida /authorize, la aprueba la persona en
// la pantalla de consentimiento (con su sesión) y se canjea UNA vez en /token.
export const mcpOauthRequests = pgTable("mcpOauthRequests", {
  id: text("id").primaryKey(),
  clientId: text("clientId").notNull().references(() => mcpOauthClients.id, { onDelete: "cascade" }),
  redirectUri: text("redirectUri").notNull(),
  state: text("state"),
  codeChallenge: text("codeChallenge").notNull(),
  scopes: jsonb("scopes").notNull().$type<string[]>(),
  resource: text("resource"),
  status: text("status").notNull().$type<"pending" | "approved" | "denied" | "used">().default("pending"),
  userId: text("userId").references(() => users.id, { onDelete: "cascade" }),
  grantedScopes: jsonb("grantedScopes").$type<string[]>(),
  projectId: text("projectId").references(() => projects.id, { onDelete: "cascade" }),
  codeHash: text("codeHash"),
  codeExpiresAt: timestamp("codeExpiresAt", { mode: "date" }),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  expiresAt: timestamp("expiresAt", { mode: "date" }).notNull(),
}, (t) => [uniqueIndex("mcpOauthRequests_codeHash_uq").on(t.codeHash)]);

// LOS REFRESH TOKENS (`olr_`): rotatorios, por familia (la conexión), con
// ventana de gracia para el anterior. Sólo la huella.
export const mcpRefreshTokens = pgTable("mcpRefreshTokens", {
  id: text("id").primaryKey(),
  hash: text("hash").notNull(),
  familyId: text("familyId").notNull(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: text("clientId").notNull(),
  scopes: jsonb("scopes").notNull().$type<string[]>(),
  projectId: text("projectId").references(() => projects.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  expiresAt: timestamp("expiresAt", { mode: "date" }).notNull(),
  rotatedAt: timestamp("rotatedAt", { mode: "date" }),
  revokedAt: timestamp("revokedAt", { mode: "date" }),
}, (t) => [
  uniqueIndex("mcpRefreshTokens_hash_uq").on(t.hash),
  index("mcpRefreshTokens_familyId_idx").on(t.familyId),
  index("mcpRefreshTokens_userId_idx").on(t.userId),
]);

/**
 * LEN POR CORREO (lib/len-email): cada correo a Len, GUARDADO antes de correr su
 * turno. Como hacen los grandes con el correo que reciben: primero se apunta,
 * luego se trabaja. `dedupeKey` (el Message-ID, o una huella si no lo trae) es
 * único: el mismo correo entregado dos veces no lanza dos turnos ni cobra dos
 * veces. Si el servidor se reinicia, `resumeEmailRequests` retoma lo pendiente.
 * `id` es también el id de la fila del turno en el chat (`projectChatMessages`).
 */
export const lenEmailRequests = pgTable(
  "lenEmailRequests",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    dedupeKey: text("dedupeKey").notNull(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** Quien escribió (dueño o editor): el turno corre como él. */
    userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Su dirección: a ella va la respuesta. */
    sender: text("sender").notNull(),
    subject: text("subject").notNull(),
    texto: text("texto").notNull(),
    idioma: text("idioma").notNull(),
    /** El Message-ID que contesta la respuesta (para el hilo del correo). */
    inReplyTo: text("inReplyTo"),
    /** Lo que Len dijo al cerrar, guardado ANTES de mandarlo: si el envío se
     *  corta, se reenvía sin repetir el turno. */
    respuesta: text("respuesta"),
    contestadoAt: timestamp("contestadoAt", { mode: "date" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("lenEmailRequests_dedupeKey_uq").on(t.dedupeKey),
    index("lenEmailRequests_project_createdAt_idx").on(t.projectId, t.createdAt),
  ],
);

// LEN'S SCHEDULED TASKS (spec local 2026-10-29-tareas-programadas, §7.4). A task is DeepSeek's
// ScheduleRecord (lib/scheduled-tasks/deepseek/) plus who asked, in which project, language and zone;
// `scheduledAt` mirrors `record.scheduledAt` so the scheduler can index it. Created by
// `npm run scheduled-tasks:migrate` (scripts/scheduled-tasks-migrate-sql.ts).
export const scheduledTasks = pgTable(
  "scheduledTasks",
  {
    /** DeepSeek's schedule id: the same one the model reads. */
    id: text("id").primaryKey(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** Who asked Len for it: the turn runs as them and the email goes to them. The owner pays. */
    createdBy: text("createdBy").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** The person's agent that asked for it, whose turn it runs (spec local 2026-11-19-agentes-para-todos, §6.4); null =
     *  Len. Deleting the agent deletes it: the FK is added by `assistants:migrate` (scripts/assistants-migrate-sql.ts). */
    assistantId: text("assistantId"),
    /** Their interface language, for the email. */
    locale: text("locale").notNull(),
    /** The zone of the turn that created it, for rules that carry none. */
    timeZone: text("timeZone").notNull(),
    record: jsonb("record").$type<ScheduleRecord>().notNull(),
    scheduledAt: timestamp("scheduledAt", { mode: "date", withTimezone: true }).notNull(),
    status: text("status").$type<"active" | "inactive">().notNull().default("active"),
    /** Paused by a person (spec local 2026-10-31-len-movil, §5.5): not due while set; still `active`,
     *  so it counts in the limit of ten. Only recurring tasks are paused. */
    pausedAt: timestamp("pausedAt", { mode: "date", withTimezone: true }),
    lastRunId: text("lastRunId"),
    /** The chat it was asked in (an `agentChats` id): its runs land there. NULL = asked before chats had ids. */
    conversationId: text("conversationId"),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("scheduledTasks_status_scheduledAt_idx").on(t.status, t.scheduledAt),
    index("scheduledTasks_projectId_idx").on(t.projectId),
  ],
);

/** One run of a scheduled task: its id is the chat row's, so the turn, its email and this row match. */
export const scheduledTaskRuns = pgTable(
  "scheduledTaskRuns",
  {
    id: text("id").primaryKey(),
    taskId: text("taskId").notNull().references(() => scheduledTasks.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull(),
    occurrenceAt: timestamp("occurrenceAt", { mode: "date", withTimezone: true }).notNull(),
    claimedAt: timestamp("claimedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    /** When the process that claimed it started: a run left unfinished by another process was cut. */
    processStartedAt: timestamp("processStartedAt", { mode: "date", withTimezone: true }).notNull(),
    startedAt: timestamp("startedAt", { mode: "date", withTimezone: true }),
    finishedAt: timestamp("finishedAt", { mode: "date", withTimezone: true }),
    outcome: text("outcome").$type<ScheduledRunOutcome>(),
    reason: text("reason"),
    /** What Len said at the end, saved BEFORE the email goes: a failed send is resent, never re-run. */
    reply: text("reply"),
    emailedAt: timestamp("emailedAt", { mode: "date", withTimezone: true }),
    /** The chat the run ran in (an `agentChats` id): the clock opens it, the email links to it. */
    conversationId: text("conversationId"),
  },
  (t) => [index("scheduledTaskRuns_claimedAt_idx").on(t.claimedAt), index("scheduledTaskRuns_taskId_occurrenceAt_idx").on(t.taskId, t.occurrenceAt)],
);

export type ScheduledRunOutcome = "done" | "no_credits" | "member_cap" | "cut" | "failed" | "missed" | "plan_required" | "no_access" | "agent_gone";

// «LEN QUE AVISA» (spec local 2026-11-03-len-que-avisa): a task that wakes on a change of a source, not on
// the time. DeepSeek's event-triggered automation tasks: an instruction, a source with its parameters and the
// state the trigger last saw. They share the scheduled tasks' tools, their cap of ten and their screens, and
// live apart so DeepSeek's schedule domain stays as it was. `npm run scheduled-tasks:migrate`.
export const eventTasks = pgTable(
  "eventTasks",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** Who asked Len for it: they get its notices. The owner pays. */
    createdBy: text("createdBy").notNull().references(() => users.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    timeZone: text("timeZone").notNull(),
    title: text("title").notNull(),
    /** The instruction, in the owner's words, with the facts the judgment needs. */
    prompt: text("prompt").notNull(),
    source: text("source").$type<"app_rows" | "form_submissions" | "visitor_chat" | "app_users" | "traffic" | "github">().notNull(),
    params: jsonb("params").$type<Record<string, unknown>>().notNull(),
    /** What the trigger last saw (the source's cursor). */
    state: jsonb("state").$type<Record<string, unknown>>(),
    status: text("status").$type<"active" | "inactive">().notNull().default("active"),
    pausedAt: timestamp("pausedAt", { mode: "date", withTimezone: true }),
    nextCheckAt: timestamp("nextCheckAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    lastCheckedAt: timestamp("lastCheckedAt", { mode: "date", withTimezone: true }),
    /** The day (YYYY-MM-DD in the task's zone) `judgesThatDay` counts. */
    judgeDay: text("judgeDay"),
    judgesThatDay: integer("judgesThatDay").notNull().default(0),
    /** The task's own conversation: where Len judges, apart from the project chat. */
    transcript: jsonb("transcript").$type<unknown[]>(),
    /** The chat it was asked in (an `agentChats` id): «Hazlo» runs land there. NULL = asked before chats had ids. */
    conversationId: text("conversationId"),
    /** When its judge last ran: the owner's decisions on its cards after this reach the next judge, once. */
    lastJudgedAt: timestamp("lastJudgedAt", { mode: "date", withTimezone: true }),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("eventTasks_status_nextCheckAt_idx").on(t.status, t.nextCheckAt), index("eventTasks_projectId_idx").on(t.projectId)],
);

/** What the trigger did with a change: delivered to the judge, filtered with its reason, or failed. */
export const eventTaskRecords = pgTable(
  "eventTaskRecords",
  {
    id: text("id").primaryKey(),
    taskId: text("taskId").notNull().references(() => eventTasks.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** `applied` / `sent`: what the owner's «Hazlo» did (spec local 2026-11-04-hazlo, §7.3). */
    kind: text("kind").$type<"delivered" | "filtered" | "failed" | "applied" | "sent">().notNull(),
    reason: text("reason"),
    /** Consecutive failures with the same cause are one record. */
    count: integer("count").notNull().default(1),
    candidate: jsonb("candidate").$type<Record<string, unknown>>(),
    /** A delivered record: `pending` until its judge ran, then `done`. */
    judge: text("judge").$type<"pending" | "done">(),
    notified: boolean("notified"),
    /** The owner's note for judging this record again (spec local 2026-11-04-hazlo, §7.6.7). */
    note: text("note"),
    firstAt: timestamp("firstAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    lastAt: timestamp("lastAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("eventTaskRecords_taskId_lastAt_idx").on(t.taskId, t.lastAt)],
);

/** What `automation_notify` left for the owner: a card they accept («Hazlo») or dismiss («Ahora no»). */
export const eventTaskCards = pgTable(
  "eventTaskCards",
  {
    id: text("id").primaryKey(),
    taskId: text("taskId").notNull().references(() => eventTasks.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    recordId: text("recordId").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    proposedAction: text("proposedAction").notNull(),
    status: text("status").$type<"pending" | "accepted" | "dismissed" | "replaced">().notNull().default("pending"),
    decidedBy: text("decidedBy"),
    decidedAt: timestamp("decidedAt", { mode: "date", withTimezone: true }),
    /** The chat row of the turn «Hazlo» launched. */
    acceptedRowId: text("acceptedRowId"),
    /** What the card does, each with its own state (spec local 2026-11-04-hazlo, §7.1); null on older cards. */
    actions: jsonb("actions").$type<import("@/lib/event-tasks/actions/types").CardActionRecord[]>(),
    /** The row or person it is about: a new card replaces only a pending one with the same key. */
    subjectKey: text("subjectKey"),
    /** «¿Qué cambiarías?» from «Ahora no». */
    dismissNote: text("dismissNote"),
    /** Len's answer when the owner had it look again and it made no new card (spec local 2026-11-04-hazlo, §7.6.3). */
    lookedAgain: text("lookedAgain"),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("eventTaskCards_projectId_status_idx").on(t.projectId, t.status)],
);

/** TOOLS MADE BY LEN (spec local 2026-11-04-herramientas-hechas-por-len, §4.2): an installed release, immutable and
 *  content-addressed. Its files never reach the public disk; the tool's private host serves them. */
export const toolReleases = pgTable("toolReleases", {
  sha: text("sha").primaryKey(),
  projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  files: jsonb("files").$type<Record<string, { content: string; contentType: string }>>().notNull(),
  /** Phase 3 (§4.6): the version's job files (`/jobs/**`, `/package.json`, its lockfile, `/requirements.txt`) — what a
   *  job runs, never served by the tool's host. */
  jobFiles: jsonb("jobFiles").$type<Record<string, string>>().notNull().default({}),
  /** Phase 4 (§4.7): its MCP server and the operations its `tools/list` gave at install, checked — what Len is
   *  declared. Null without one, or when the functions were off. */
  mcp: jsonb("mcp").$type<{ serverName: string; function: string; tools: { name: string; description: string; inputSchema: Record<string, unknown> }[] } | null>(),
  createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
});

/** A tool installed for a person (§4.12): one row per person and tool project. Removing keeps the row
 *  (Restaurar); the host label is fixed for the row's life. */
export const toolInstallations = pgTable(
  "toolInstallations",
  {
    id: text("id").primaryKey(),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    releaseSha: text("releaseSha").notNull(),
    placement: text("placement").$type<"rail" | "project">().notNull(),
    titles: jsonb("titles").$type<Record<string, string>>().notNull().default({}),
    descriptions: jsonb("descriptions").$type<Record<string, string>>().notNull().default({}),
    iconPath: text("iconPath").notNull(),
    hostLabel: text("hostLabel").notNull(),
    /** Phase 5 (§4.14): the phone's own private label, framed only by the phone app — set when the phone first opens it. */
    phoneHostLabel: text("phoneHostLabel"),
    enabled: boolean("enabled").notNull().default(true),
    installedAt: timestamp("installedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removedAt", { mode: "date", withTimezone: true }),
  },
  (t) => [
    uniqueIndex("toolInstallations_person_project_idx").on(t.personId, t.projectId),
    uniqueIndex("toolInstallations_hostLabel_idx").on(t.hostLabel),
    uniqueIndex("toolInstallations_phoneHostLabel_idx").on(t.phoneHostLabel),
    index("toolInstallations_personId_idx").on(t.personId),
  ],
);

/** WORKSPACE THEMES (spec local 2026-11-27-temas-del-workspace, §12.1): an installed version of a theme project, immutable
 *  and content-addressed. Its scenes are CHECKED SVG TEXT inside `themes` — no file is read again when one is served.
 *  Tables of their own and not `toolInstallations`: a theme has no app to bundle, no functions, no data to migrate.
 *  `npm run themes:migrate`. */
export const themeReleases = pgTable("themeReleases", {
  sha: text("sha").primaryKey(),
  projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  /** The manifest's themes, checked; each `scene` is the SVG source (`StoredThemeDefinition`). */
  themes: jsonb("themes").$type<import("@/lib/themes/types").StoredThemeDefinition[]>().notNull(),
  /** What each scene costs the screen (`checkScene`), by theme id; a theme without a scene has no entry. */
  costs: jsonb("costs").$type<Record<string, import("@/lib/themes/scene-check").SceneCost>>().notNull().default({}),
  /** The glass opacity the contrast gate raised for a theme (by id), over the one its manifest declared; absent = as declared. */
  glassAdjusted: jsonb("glassAdjusted").$type<Record<string, number>>().notNull().default({}),
  /** What each scene measured under Len's panel (`#rrggbb`), by the sha256 of its checked SVG: a reinstall reuses it for
   *  a scene that did not change instead of measuring it again. A scene that could not be measured has no entry. */
  measured: jsonb("measured").$type<Record<string, string>>().notNull().default({}),
  /** The themes (by id) whose declared tint the gate IGNORED — no opacity up to the cap made the main text read with it —
   *  for the workspace's own surface of its window; the layer paints that one. */
  tintIgnored: jsonb("tintIgnored").$type<Record<string, true>>().notNull().default({}),
  createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
});

/** A theme project installed for a person: one row per person and project. Removing keeps the row (a reinstall brings
 *  it back); installing again moves it to the new version. */
export const themeInstallations = pgTable(
  "themeInstallations",
  {
    id: text("id").primaryKey(),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    releaseSha: text("releaseSha").notNull(),
    installedAt: timestamp("installedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removedAt", { mode: "date", withTimezone: true }),
  },
  (t) => [
    uniqueIndex("themeInstallations_person_project_idx").on(t.personId, t.projectId),
    index("themeInstallations_personId_idx").on(t.personId),
  ],
);

/** The theme a person picked: for all their OpenLen (`scope` = "everywhere") or for one project (`scope` = its id). No
 *  foreign key on `scope` — it is not always a project — so a deleted project leaves its pick behind, harmlessly: nothing
 *  asks for that scope again. The more specific pick wins. `themeRef` is `bundled:<id>` or `installed:<installationId>:<themeId>`. */
export const workspaceThemeChoices = pgTable(
  "workspaceThemeChoices",
  {
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    scope: text("scope").notNull(),
    themeRef: text("themeRef").notNull(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.scope] })],
);

/** AN APP INSTALLED ON THE DESKTOP (spec local 2026-11-26-apps-en-el-escritorio, §4.2): a frozen release of an app
 *  project, opened in a window of its own as a PWA from openlen.com. One row per person and project; removing keeps the
 *  row, the host label is fixed for its life, and its release lives in `toolReleases`. `npm run desktop-apps:migrate`. */
export const desktopApps = pgTable(
  "desktopApps",
  {
    id: text("id").primaryKey(),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    releaseSha: text("releaseSha").notNull(),
    /** The name the person saw for the project when it was installed (the window's title): the title, or the workspace's own
     *  label — «Proyecto nuevo» in their language — for one that was never named; never the raw placeholder. */
    name: text("name").notNull(),
    /** A tool's own icon (its manifest's `iconPath`); null for an ordinary app, which gets one drawn from its name. */
    iconPath: text("iconPath"),
    /** The `toolInstallations` row it was installed from, when the project is a tool; null for an ordinary app. */
    toolInstallationId: text("toolInstallationId"),
    /** The installed VERSION's fingerprint (`versionFingerprint`, lib/desktop-apps/fingerprint.ts): the files the release was built
     *  from, the production public environment it baked in and a keyed (HMAC) stamp of the production function secrets it deployed —
     *  never a secret's value. Tells whether the project moved since. ⚠️ Named for the files it began as; the column is not renamed
     *  so a database that already ran `desktop-apps:migrate` keeps working. */
    filesFingerprint: text("filesFingerprint").notNull(),
    /** The window's private host label (`desktopHostLabel`); fixed for the row's life. */
    hostLabel: text("hostLabel").notNull(),
    installedAt: timestamp("installedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removedAt", { mode: "date", withTimezone: true }),
  },
  (t) => [
    uniqueIndex("desktopApps_person_project_idx").on(t.personId, t.projectId),
    uniqueIndex("desktopApps_hostLabel_idx").on(t.hostLabel),
    index("desktopApps_projectId_idx").on(t.projectId),
  ],
);

/** «CREAR» CARDS (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): DeepSeek's card under one of Len's
 *  answers, proposing a tool; one press builds it in the background and installs it. `npm run tools:migrate`. */
export const toolCards = pgTable(
  "toolCards",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** The turn whose answer it follows. */
    chatRowId: text("chatRowId").notNull(),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    brief: text("brief").notNull(),
    initialContent: text("initialContent"),
    placement: text("placement").$type<"rail" | "project">().notNull(),
    customLocation: text("customLocation"),
    phase: text("phase").$type<import("@/lib/tools/cards/types").ToolCardPhase>().notNull().default("proposed"),
    toolProjectId: text("toolProjectId").references(() => projects.id, { onDelete: "set null" }),
    /** The host turn's row in the tool project (it launches the creator and closes). */
    hostRowId: text("hostRowId"),
    /** The creator's `subagentRuns` id. */
    creatorRunId: text("creatorRunId"),
    cancelRequested: boolean("cancelRequested").notNull().default(false),
    installationId: text("installationId"),
    error: text("error"),
    review: jsonb("review").$type<import("@/lib/tools/cards/types").ToolCardReview>(),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    statusDeliveredAt: timestamp("statusDeliveredAt", { mode: "date", withTimezone: true }),
  },
  (t) => [index("toolCards_project_person_phase_idx").on(t.projectId, t.personId, t.phase), index("toolCards_chatRowId_idx").on(t.chatRowId)],
);

/** A tool's jobs (phase 3, spec local 2026-11-04-herramientas-hechas-por-len, §4.6): DeepSeek's job registry —
 *  `job-<16 hex>`, one owner (the person), a status decided once. Created by `npm run tools:migrate`. */
export const toolJobs = pgTable(
  "toolJobs",
  {
    id: text("id").primaryKey(),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    toolProjectId: text("toolProjectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** Null: the owner ran the draft in the tool project's canvas. */
    installationId: text("installationId"),
    releaseSha: text("releaseSha"),
    name: text("name").notNull(),
    title: text("title").notNull(),
    status: text("status").$type<import("@/lib/tools/jobs/types").ToolJobStatus>().notNull().default("running"),
    progress: text("progress"),
    detail: text("detail"),
    input: jsonb("input").$type<unknown>(),
    uploads: jsonb("uploads").$type<import("@/lib/tools/jobs/types").JobUpload[]>().notNull().default([]),
    result: jsonb("result").$type<unknown>(),
    delivered: jsonb("delivered").$type<import("@/lib/tools/jobs/types").DeliveredFile[]>().notNull().default([]),
    startedAt: timestamp("startedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finishedAt", { mode: "date", withTimezone: true }),
    seconds: integer("seconds").notNull().default(0),
    chargedCentis: integer("chargedCentis").notNull().default(0),
    /** The most it may run and be charged: its minutes and the install allowance (what the confirmation showed). */
    maxSeconds: integer("maxSeconds").notNull().default(0),
  },
  (t) => [index("toolJobs_person_tool_started_idx").on(t.personId, t.toolProjectId, t.startedAt), index("toolJobs_status_idx").on(t.status)],
);

/** What a person picked in OpenLen's own picker for a tool (phase 3, §4.6): the only files a job gets. The bytes are a
 *  blob (`pointer`, lib/files/blob.ts). Created by `npm run tools:migrate`. */
export const toolUploads = pgTable(
  "toolUploads",
  {
    id: text("id").primaryKey(),
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    toolProjectId: text("toolProjectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    contentType: text("contentType").notNull(),
    pointer: text("pointer").notNull(),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("toolUploads_person_idx").on(t.personId)],
);

// LEN WATCH (spec local 2026-10-30-len-watch): the owner's switches and the incidents of a
// published site that stopped loading. `npm run len-watch:migrate`.
export const lenWatchSettings = pgTable("lenWatchSettings", {
  projectId: text("projectId").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  autoFix: boolean("autoFix").notNull().default(false),
  /** Only ever true with `autoFix` (lib/len-watch/store.ts keeps it so). */
  autoPublish: boolean("autoPublish").notNull().default(false),
  muted: boolean("muted").notNull().default(false),
  locale: text("locale"),
  updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
});

// THE INDEX OF WHAT LEN DELIVERED with `present` (spec local 2026-10-31-len-movil, §5.3): the bytes stay
// in the private store and the card in the turn; this row is how the phone's «Entregado» lists them
// across projects without reading every turn. SQL in scripts/delivered-files-migrate-sql.ts.
export const deliveredFiles = pgTable(
  "deliveredFiles",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    turnId: text("turnId").notNull(),
    name: text("name").notNull(),
    url: text("url").notNull(),
    previewUrl: text("previewUrl"),
    size: integer("size").notNull(),
    contentType: text("contentType").notNull(),
    description: text("description"),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("deliveredFiles_url_idx").on(t.url), index("deliveredFiles_projectId_createdAt_idx").on(t.projectId, t.createdAt)],
);

export const lenWatchIncidents = pgTable(
  "lenWatchIncidents",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").$type<IncidentStatus>().notNull().default("open"),
    sample: jsonb("sample").$type<WatchReport>().notNull(),
    reports: integer("reports").notNull().default(1),
    summary: text("summary"),
    reason: text("reason"),
    shipsUnpublished: boolean("shipsUnpublished").notNull().default(false),
    turnRowId: text("turnRowId"),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolvedAt", { mode: "date", withTimezone: true }),
    resolution: text("resolution").$type<Resolution>(),
    fixStamp: text("fixStamp"),
    copyProjectId: text("copyProjectId"),
    branch: text("branch"),
    base: text("base"),
    bringState: text("bringState").$type<BringState>(),
  },
  // Its indexes live in the migration's SQL (scripts/len-watch-migrate-sql.ts), the partial unique
  // one on "projectId" WHERE status <> 'resolved' among them: it is the lock of «one active incident
  // per project», which Drizzle's declarations can't express.
);

/** What the last publish published (spec local 2026-10-30-len-watch, §5.5): a commit off the project's branches, the
 *  project's data as published, and the folder's files git never sees (lib/len-watch/published-sources.ts). */
export const projectPublishedSources = pgTable("projectPublishedSources", {
  projectId: text("projectId").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  commitOid: text("commitOid").notNull(),
  data: jsonb("data").$type<ProjectData>().notNull(),
  extraFiles: jsonb("extraFiles").$type<Record<string, string>>().notNull().default({}),
  publishedAt: timestamp("publishedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
});

// LAS EDGE FUNCTIONS (spec local docs/superpowers/specs/2026-10-11-edge-functions-design.md):
// lo desplegado en cada entorno, el uso del mes por proyecto y por bolsa (el
// tope de dinero), y las últimas llamadas con sus registros (7 días).
// Desde la fase 2, sus secretos (cifrados) y el paquete de producción.
// Desde la fase 3, la marca que apaga las de un proyecto.
// `npm run functions:migrate`.
export const functionDeployments = pgTable(
  "functionDeployments",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    environment: text("environment").$type<"draft" | "live">().notNull(),
    catalog: text("catalog").notNull(),
    hash: text("hash").notNull(),
    functions: jsonb("functions").$type<{ name: string; verifyJwt: boolean }[]>().notNull(),
    /** Los sourcemaps del paquete (sólo los que tienen fuentes del proyecto), en gzip y base64. */
    sourceMapsGz: text("sourceMapsGz"),
    /** El paquete de PRODUCCIÓN (gzip+base64): con él se repone si el motor lo
     *  pierde (un reinicio del motor local). En el borrador, null: se rehace de
     *  los ficheros. */
    bundleGz: text("bundleGz"),
    deployedAt: timestamp("deployedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.environment] })],
);

export const functionUsage = pgTable(
  "functionUsage",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** `AAAA-MM` en UTC. */
    month: text("month").notNull(),
    calls: integer("calls").notNull().default(0),
    nanoUsd: bigint("nanoUsd", { mode: "number" }).notNull().default(0),
    /** El aviso de cuota más alto ya dado este mes: 0, 80 o 100 (fase 3). */
    quotaAlertedPercent: integer("quotaAlertedPercent").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.month] })],
);

export const functionPools = pgTable(
  "functionPools",
  {
    month: text("month").notNull(),
    pool: text("pool").$type<"free" | "paid">().notNull(),
    reservedNanoUsd: bigint("reservedNanoUsd", { mode: "number" }).notNull().default(0),
    spentNanoUsd: bigint("spentNanoUsd", { mode: "number" }).notNull().default(0),
    /** El aviso del 80 % ya salió este mes (fase 3). */
    alertedAt: timestamp("alertedAt", { mode: "date" }),
  },
  (t) => [primaryKey({ columns: [t.month, t.pool] })],
);

export const functionInvocations = pgTable(
  "functionInvocations",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    environment: text("environment").$type<"draft" | "live">().notNull(),
    name: text("name").notNull(),
    status: integer("status").notNull(),
    errorCode: text("errorCode"),
    ms: integer("ms").notNull(),
    logs: jsonb("logs").$type<{ level: string; msg: string }[]>().notNull(),
    error: text("error"),
    startedAt: timestamp("startedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("functionInvocations_project_idx").on(t.projectId, t.environment, t.startedAt)],
);

// La IA de las apps (lib/app-ai, spec local 2026-10-15): lo que gastó cada
// proyecto de una cuenta, por mes y entorno. El tope es de la cuenta: la suma.
// Sin FK a projects: borrar un proyecto no le devuelve el gasto a la cuenta.
export const appAiSpend = pgTable(
  "appAiSpend",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** `AAAA-MM` en UTC. */
    month: text("month").notNull(),
    projectId: text("projectId").notNull(),
    environment: text("environment").$type<"draft" | "live">().notNull(),
    centicredits: integer("centicredits").notNull().default(0),
    calls: integer("calls").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month, t.projectId, t.environment] }), index("appAiSpend_project_idx").on(t.projectId, t.month)],
);

// El aviso más alto ya dado de la IA de las apps, por cuenta y mes: 80 o 100.
export const appAiAlerts = pgTable(
  "appAiAlerts",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    percent: integer("percent").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month] })],
);

// EL LIBRO DE GASTO (spec local 2026-10-16-credit-ledger): una fila por cada
// movimiento de `users.credits` y por cada gasto que paga OpenLen sin cobrarlo.
// Guarda lo cobrado (`centicredits`, negativo si se devolvió), lo que valía a la
// tarifa de cobro antes de topes (`listCenticredits`) y lo que costó de verdad a
// la tarifa de costo (`costMicroUsd`, NULL = no se sabe, nunca 0). Se escribe
// SÓLO desde lib/credit-ledger.ts, en la misma sentencia que mueve el saldo.
// `npm run credit-ledger:migrate`.
export const creditLedger = pgTable(
  "creditLedger",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** El plan de quien paga EN EL MOMENTO del movimiento. */
    plan: text("plan").notNull(),
    actorId: text("actorId"),
    /** Sin FK, como appAiSpend: borrar un proyecto no borra lo gastado. */
    projectId: text("projectId"),
    surface: text("surface").notNull(),
    refId: text("refId"),
    centicredits: integer("centicredits").notNull(),
    listCenticredits: integer("listCenticredits"),
    costMicroUsd: bigint("costMicroUsd", { mode: "number" }),
    provider: text("provider"),
    model: text("model"),
    inputTokens: integer("inputTokens"),
    cachedTokens: integer("cachedTokens"),
    outputTokens: integer("outputTokens"),
    reasoningTokens: integer("reasoningTokens"),
    balanceAfter: integer("balanceAfter"),
    outcome: text("outcome"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("creditLedger_userId_createdAt_idx").on(t.userId, t.createdAt),
    index("creditLedger_createdAt_idx").on(t.createdAt),
  ],
);

// LAYER 0 OF LEN 3.1 (spec local 2026-10-24-len-3-1-layers-0-1, §4.1): one row per
// call Len makes to the provider — cost, cache, the cause of any cache break and
// what each tool batch did. Hashes and codes only, never customer text. Written by
// lib/agent/telemetry/step-recorder.ts; pruned to 90 days by its store.
export const agentRequestSteps = pgTable(
  "agentRequestSteps",
  {
    id: text("id").primaryKey(),
    /** Sin FK, como creditLedger: borrar un proyecto no borra lo medido. */
    projectId: text("projectId").notNull(),
    turnId: text("turnId").notNull(),
    step: integer("step").notNull(),
    kind: text("kind").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    effort: text("effort"),
    startedAt: timestamp("startedAt", { mode: "date" }).notNull(),
    durationMs: integer("durationMs").notNull(),
    firstByteMs: integer("firstByteMs"),
    longestGapMs: integer("longestGapMs"),
    inputTokens: integer("inputTokens"),
    cachedTokens: integer("cachedTokens"),
    outputTokens: integer("outputTokens"),
    reasoningTokens: integer("reasoningTokens"),
    systemHash: text("systemHash"),
    toolsHash: text("toolsHash"),
    prefixHash: text("prefixHash").notNull(),
    messageCount: integer("messageCount").notNull(),
    turnFirstMessageCount: integer("turnFirstMessageCount"),
    messageHashes: jsonb("messageHashes"),
    tools: jsonb("tools"),
    repeats: jsonb("repeats"),
    cacheBreak: jsonb("cacheBreak"),
    endReason: text("endReason"),
    /** A subagent's call (spec local 2026-11-01-subagentes-de-len): its run's id; the person's own assistant with a
     *  visitor: `assistant-visitor:<assistantId>`; null for Len's. Len's baseline reads only the nulls. */
    subagentId: text("subagentId"),
    /** Len mini's or Odyssey's call (`"mini"` / `"dynamis"`); null for Len's own. */
    mode: text("mode"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("agentRequestSteps_projectId_kind_createdAt_idx").on(t.projectId, t.kind, t.createdAt),
    index("agentRequestSteps_createdAt_idx").on(t.createdAt),
  ],
);

// LEN'S SUBAGENTS (spec local 2026-11-01-subagentes-de-len): one row per child Len started — its task,
// how it ended, what it saw and did, and what it cost. `npm run subagents:migrate`.
export const subagentRuns = pgTable(
  "subagentRuns",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** The chat row of the turn that started it: its card lives there, and its changes undo with it. */
    chatRowId: text("chatRowId").notNull(),
    turnId: text("turnId").notNull(),
    /** Who was talking: the woken turn runs as them. The owner pays. */
    personId: text("personId").notNull(),
    preset: text("preset").notNull(),
    description: text("description").notNull(),
    prompt: text("prompt").notNull(),
    status: text("status").$type<"running" | "completed" | "aborted" | "error" | "budget" | "turn_limit">().notNull().default("running"),
    transcript: jsonb("transcript"),
    actions: jsonb("actions").$type<unknown[]>().notNull().default([]),
    finalText: text("finalText"),
    diagnostic: text("diagnostic"),
    usage: jsonb("usage"),
    toolUses: integer("toolUses").notNull().default(0),
    durationMs: integer("durationMs"),
    chargedCenticredits: integer("chargedCenticredits").notNull().default(0),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp("settledAt", { mode: "date", withTimezone: true }),
    noticeDeliveredAt: timestamp("noticeDeliveredAt", { mode: "date", withTimezone: true }),
    /** Phase 2: forked from Len's conversation (`subagent_fork`), so it resumes with Len's own system prompt. */
    forked: boolean("forked").notNull().default(false),
    /** Started while Len was in plan mode: it stays read-only when woken later (its scope was fixed at start). */
    planMode: boolean("planMode").notNull().default(false),
    /** Phase 4 (`isolation: "worktree"`): its copy (a hidden child project), its branch and the draft it started from. */
    worktreeCopyId: text("worktreeCopyId"),
    worktreeBranch: text("worktreeBranch"),
    worktreeBase: text("worktreeBase"),
    /** `len-spark` when it runs in Len Spark (lib/agent/subagents/spark.ts), so a later wake keeps it; null, in Len's mode. */
    model: text("model").$type<import("@/lib/agent/subagents/card").SubagentModel>(),
    /** How its copy came back into the draft (`WorktreeOutcome`, lib/agent/subagents/notice.ts). */
    worktreeOutcome: jsonb("worktreeOutcome").$type<import("@/lib/agent/subagents/notice").WorktreeOutcome>(),
    /** Who works on it: this server, or an agent on the person's computer (lib/agent/local-team). */
    executor: text("executor").$type<"server" | "device">().notNull().default("server"),
    /** The one computer that may take it. */
    deviceId: text("deviceId"),
    /** Since when it can be taken; while it waits for the person's yes (`needsOk`), null. */
    offeredAt: timestamp("offeredAt", { mode: "date", withTimezone: true }),
    claimedAt: timestamp("claimedAt", { mode: "date", withTimezone: true }),
    heartbeatAt: timestamp("heartbeatAt", { mode: "date", withTimezone: true }),
    stopRequested: boolean("stopRequested").notNull().default(false),
    needsOk: boolean("needsOk").notNull().default(false),
    /** How to go on with Len when it ends, also after a restart. */
    launch: jsonb("launch").$type<import("@/lib/agent/local-team/store").DeviceLaunch>(),
    outcome: jsonb("outcome").$type<import("@/lib/agent/local-team/store").DeviceOutcome>(),
  },
  (t) => [
    index("subagentRuns_projectId_status_idx").on(t.projectId, t.status),
    index("subagentRuns_chatRowId_idx").on(t.chatRowId),
    index("subagentRuns_deviceId_running_idx").on(t.deviceId).where(sqlOp`${t.status} = 'running'`),
  ],
);

// La revisión de seguridad al publicar (lib/security-review, spec local
// 2026-10-15-security-review-design): una fila por proyecto y huella — lo que
// encontraron las reglas y el modelo, y lo que costó (lo paga OpenLen).
export const securityReviews = pgTable(
  "securityReviews",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    status: text("status").$type<ReviewStatus>().notNull(),
    phase0: jsonb("phase0").$type<Finding[]>().notNull().default([]),
    findings: jsonb("findings").$type<Finding[]>().notNull().default([]),
    fileHashes: jsonb("fileHashes").$type<Record<string, string>>().notNull().default({}),
    costCentiCredits: integer("costCentiCredits").notNull().default(0),
    failReason: text("failReason"),
    startedAt: timestamp("startedAt", { mode: "date" }).notNull().defaultNow(),
    finishedAt: timestamp("finishedAt", { mode: "date" }),
    shownToAgentAt: timestamp("shownToAgentAt", { mode: "date" }),
    acceptedBy: text("acceptedBy"),
    acceptedAt: timestamp("acceptedAt", { mode: "date" }),
    // Se publicó con esta revisión. `baseFiles`, la copia de lo que revisó, es la
    // base de la siguiente (como la rama base de un PR): sólo la última la guarda.
    publishedAt: timestamp("publishedAt", { mode: "date" }),
    baseFiles: jsonb("baseFiles").$type<Record<string, string>>(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.fingerprint] }), index("securityReviews_started_idx").on(t.startedAt)],
);

// Lo que el dueño o un editor aceptó con «Publicar igual», por la clave estable
// del hallazgo: no vuelve a frenar aunque cambie el código.
export const securityAcceptances = pgTable(
  "securityAcceptances",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    finding: jsonb("finding").$type<Finding>().notNull(),
    acceptedBy: text("acceptedBy").notNull(),
    acceptedAt: timestamp("acceptedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.key] })],
);

/** Los secretos de las funciones (`supabase secrets set`, la tarjeta de Len): el
 *  valor cifrado con `encryptToken` y su huella sha256, que es lo único que
 *  vuelve a salir. Una fila por proyecto, entorno y nombre. */
export const functionSecrets = pgTable(
  "functionSecrets",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    environment: text("environment").$type<"draft" | "live">().notNull(),
    name: text("name").notNull(),
    valueEncrypted: text("valueEncrypted").notNull(),
    digest: text("digest").notNull(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
    updatedBy: text("updatedBy"),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.environment, t.name] })],
);

/** The Stripe account behind each environment's key (spec local
 *  2026-10-21-stripe-integration, §7). Never the key: that one is the function
 *  secret `STRIPE_SECRET_KEY`. Created by scripts/stripe-migrate.ts. */
export const stripeAccounts = pgTable(
  "stripeAccounts",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    environment: text("environment").$type<"draft" | "live">().notNull(),
    accountId: text("accountId").notNull(),
    accountName: text("accountName"),
    keyKind: text("keyKind").$type<"sk" | "rk">().notNull(),
    chargesEnabled: boolean("chargesEnabled"),
    checkedAt: timestamp("checkedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.environment] })],
);

/** A project's test-mode Stripe objects and, once published, their live twin. */
export const stripeObjects = pgTable(
  "stripeObjects",
  {
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    testId: text("testId").notNull(),
    kind: text("kind")
      .$type<"product" | "price" | "payment_link" | "shipping_rate" | "portal_configuration" | "webhook_endpoint">()
      .notNull(),
    testUrl: text("testUrl"),
    lookupKey: text("lookupKey"),
    functionName: text("functionName"),
    secretName: text("secretName"),
    source: text("source").$type<"cli" | "files">().notNull(),
    liveId: text("liveId"),
    liveUrl: text("liveUrl"),
    fingerprint: text("fingerprint"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    syncedAt: timestamp("syncedAt", { mode: "date" }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.testId] })],
);

/** A project's sending domain in OpenLen's customers' Resend account (spec local
 *  2026-10-22-email-integration, §6.1). One per project; a host belongs to one
 *  project. Created by scripts/email-migrate.ts. */
export const emailDomains = pgTable("emailDomains", {
  projectId: text("projectId")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  sendingHost: text("sendingHost").notNull().unique(),
  showAsRoot: boolean("showAsRoot").notNull().default(false),
  resendDomainId: text("resendDomainId").notNull(),
  records: jsonb("records").$type<DnsRecord[]>().notNull(),
  status: text("status").$type<EmailDomainStatus>().notNull(),
  lastCheckedAt: timestamp("lastCheckedAt", { mode: "date" }),
  verifiedAt: timestamp("verifiedAt", { mode: "date" }),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
});

/** One recipient of one email from a project (never the body); kept 30 days. */
export const emailMessages = pgTable(
  "emailMessages",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    ownerId: text("ownerId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    environment: text("environment").$type<"draft" | "live">().notNull(),
    kind: text("kind").$type<EmailKind>().notNull(),
    toAddress: text("toAddress").notNull(),
    subject: text("subject").notNull(),
    status: text("status").$type<EmailMessageStatus>().notNull(),
    reason: text("reason"),
    resendId: text("resendId"),
    tag: text("tag"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("emailMessages_project_idx").on(t.projectId, t.createdAt),
    index("emailMessages_owner_idx").on(t.ownerId, t.kind, t.createdAt),
    index("emailMessages_resend_idx").on(t.resendId),
  ],
);

/** The emails an account sent from its domains in a calendar month (UTC), against its plan's allowance. */
export const emailUsage = pgTable(
  "emailUsage",
  {
    ownerId: text("ownerId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    sent: integer("sent").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.month] })],
);

/** OpenLen's switch: a project or an account that may not send (abuse; spec 6.10). Set with scripts/email-block.ts. */
export const emailBlocks = pgTable(
  "emailBlocks",
  {
    scope: text("scope").$type<"project" | "owner">().notNull(),
    id: text("id").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.id] })],
);

/** The Shopify store a project sells from, without a key (spec local
 *  2026-10-22-shopify-storefront, §7). One per project; two projects may share a
 *  store. Nothing secret. Created by scripts/shopify-migrate.ts. */
export const shopifyStores = pgTable("shopifyStores", {
  projectId: text("projectId")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  shopDomain: text("shopDomain").notNull(),
  primaryDomain: text("primaryDomain").notNull(),
  name: text("name").notNull(),
  currency: text("currency").notNull(),
  country: text("country").notNull(),
  productsCount: integer("productsCount").notNull(),
  collectionsCount: integer("collectionsCount").notNull(),
  checkedAt: timestamp("checkedAt", { mode: "date" }).notNull(),
  connectedAt: timestamp("connectedAt", { mode: "date" }).notNull().defaultNow(),
  connectedBy: text("connectedBy").references(() => users.id, { onDelete: "set null" }),
});

/** Las Edge Functions APAGADAS de un proyecto (abuso; spec local 2026-10-11,
 *  Parte 3): con fila, sus llamadas contestan 503. La pone y la quita el
 *  operador con SQL (infra/FUNCTIONS_RUNBOOK.md). */
export const functionBlocks = pgTable("functionBlocks", {
  projectId: text("projectId")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  blockedAt: timestamp("blockedAt", { mode: "date" }).notNull().defaultNow(),
});

// GIT FOR LEN (spec local 2026-10-15-git-for-len, §2): each project's repository. Objects are
// git's, byte for byte (blob, tree, commit; the oid is git's SHA-1), immutable and per project;
// `projectGitRepos` holds `main`, the index and the compare-and-swap version.
const bytea = customType<{ data: Uint8Array; driverData: Buffer | string }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => (typeof value === "string" ? Buffer.from(value.startsWith("\\x") ? value.slice(2) : value, "hex") : value),
});

export const projectGitObjects = pgTable(
  "projectGitObjects",
  {
    projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
    oid: text("oid").notNull(),
    type: text("type").notNull(),
    content: bytea("content").notNull(),
    /** A binary of the folder (spec local 2026-10-28-ficheros-al-nivel-de-claude-code): its blob pointer; then
     *  `content` is empty, the bytes are in storage. */
    blobPointer: text("blobPointer"),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.oid] })],
);

export const projectGitRepos = pgTable("projectGitRepos", {
  projectId: text("projectId").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  head: text("head").notNull(),
  index: jsonb("index").$type<Record<string, string>>().notNull(),
  /** Every local branch → its commit (spec local 2026-10-28-ficheros-al-nivel-de-claude-code, §8); empty = only main. */
  refs: jsonb("refs").$type<Record<string, string>>().notNull().default({}),
  /** The checked-out branch: `head` is its commit. */
  currentBranch: text("currentBranch").notNull().default("main"),
  /** A merge in progress (same spec, §8): the commit merged in, its message and the unmerged paths; null = none. */
  mergeState: jsonb("mergeState").$type<{ theirs: string; message: string; conflicts: Record<string, "UU" | "AA" | "UD" | "DU"> }>(),
  /** The remotes (same spec, §8): name → its URL, never with credentials, and its remote-tracking branches. */
  remotes: jsonb("remotes").$type<Record<string, { url: string; refs: Record<string, string> }>>().notNull().default({}),
  /** Each local branch's upstream: branch → the remote and its branch there. */
  upstreams: jsonb("upstreams").$type<Record<string, { remote: string; branch: string }>>().notNull().default({}),
  version: integer("version").notNull().default(0),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
});

// LA TERMINAL REAL (spec local 2026-10-21-real-terminal-e2b): la caja de E2B de cada
// proyecto. La fila nace al reservarla (sin caja todavía) y sólo un turno la tiene a la
// vez; `syncedManifest` es lo que la caja y la copia buena tenían en común al pausarla.
// SQL en scripts/sandbox-migrate.ts.
export const projectSandboxes = pgTable("projectSandboxes", {
  projectId: text("projectId").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  sandboxId: text("sandboxId"),
  template: text("template"),
  state: text("state").$type<"none" | "running" | "paused">().notNull().default("none"),
  syncedManifest: jsonb("syncedManifest").$type<Record<string, string>>().notNull().default({}),
  heldBy: text("heldBy"),
  pausedAt: timestamp("pausedAt", { withTimezone: true }),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("projectSandboxes_pausedAt_idx").on(t.pausedAt)]);

// Len 3.0 deliverables. Sources never enter projectFiles or the app's release.
// SQL migration/immutable-source trigger: lib/artifacts/migration.ts.
export const artifactRequests = pgTable("artifactRequests", {
  id: text("id").primaryKey(),
  projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  sourceMessageId: text("sourceMessageId").notNull(),
  createdBy: text("createdBy").notNull().references(() => users.id),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique().on(t.projectId, t.sourceMessageId), unique().on(t.id, t.projectId)]);

export const artifacts = pgTable("artifacts", {
  id: text("id").primaryKey(),
  projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  requestId: text("requestId").notNull(),
  kind: text("kind").$type<ArtifactKind>().notNull(),
  title: text("title").notNull(),
  brief: text("brief").notNull(),
  createdBy: text("createdBy").notNull().references(() => users.id),
  visibility: text("visibility").$type<ArtifactVisibility>().notNull(),
  itemKey: text("itemKey"),
  currentRevision: integer("currentRevision").notNull().default(0),
  lastReadyRevision: integer("lastReadyRevision"),
  status: text("status").$type<ArtifactStatus>().notNull().default("draft"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  foreignKey({ columns: [t.requestId, t.projectId], foreignColumns: [artifactRequests.id, artifactRequests.projectId] }).onDelete("cascade"),
  index("artifacts_project_created_idx").on(t.projectId, t.createdAt, t.id),
  check("artifacts_kind_check", sqlOp`${t.kind} in ('dashboard','slides','image','motion')`),
  check("artifacts_visibility_check", sqlOp`${t.visibility} in ('owner','project')`),
  uniqueIndex("artifacts_request_item_idx").on(t.requestId, t.itemKey),
  check("artifacts_currentRevision_check", sqlOp`${t.currentRevision} >= 0`),
  check("artifacts_status_check", sqlOp`${t.status} in ('draft','queued','running','validating','storing','ready','failed','cancelled','needs_attention')`),
]);

export const artifactRevisions = pgTable("artifactRevisions", {
  artifactId: text("artifactId").notNull().references(() => artifacts.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  files: jsonb("files").$type<Record<string, string>>().notNull().default({}),
  manifest: jsonb("manifest").$type<Record<string, unknown>>().notNull().default({}),
  dependencies: jsonb("dependencies").$type<ArtifactDependency[]>().notNull().default([]),
  sourceRef: jsonb("sourceRef").$type<ArtifactSourceRef>(),
  sealedAt: timestamp("sealedAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  outputs: jsonb("outputs").$type<ArtifactOutput[]>().notNull().default([]),
  evidence: jsonb("evidence").$type<ArtifactEvidence>(),
}, (t) => [primaryKey({ columns: [t.artifactId, t.revision] }), check("artifactRevisions_revision_check", sqlOp`${t.revision} >= 0`)]);

export const artifactJobs = pgTable("artifactJobs", {
  id: text("id").primaryKey(),
  actorId: text("actorId").references(() => users.id),
  artifactId: text("artifactId").notNull().references(() => artifacts.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  operation: text("operation").notNull(),
  optionsHash: text("optionsHash").notNull(),
  options: jsonb("options").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").$type<ArtifactJobStatus>().notNull().default("queued"),
  attempt: integer("attempt").notNull().default(0),
  workerId: text("workerId"),
  fencingToken: text("fencingToken"),
  leaseUntil: timestamp("leaseUntil", { withTimezone: true }),
  cancelRequested: boolean("cancelRequested").notNull().default(false),
  externalStartedAt: timestamp("externalStartedAt", { withTimezone: true }),
  errorCode: text("errorCode"),
  diagnostics: jsonb("diagnostics").$type<readonly string[]>().notNull().default([]),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  foreignKey({ columns: [t.artifactId, t.revision], foreignColumns: [artifactRevisions.artifactId, artifactRevisions.revision] }).onDelete("cascade"),
  unique().on(t.artifactId, t.revision, t.operation, t.optionsHash),
  index("artifactJobs_claim_idx").on(t.status, t.createdAt),
  check("artifactJobs_status_check", sqlOp`${t.status} in ('queued','running','validating','storing','completed','failed','cancelled','needs_attention')`),
]);

export const artifactEvents = pgTable("artifactEvents", {
  cursor: bigserial("cursor", { mode: "bigint" }).primaryKey(),
  projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  requestId: text("requestId").notNull().references(() => artifactRequests.id, { onDelete: "cascade" }),
  artifactId: text("artifactId").notNull().references(() => artifacts.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  type: text("type").notNull(),
  jobId: text("jobId").references(() => artifactJobs.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("artifactEvents_project_cursor_idx").on(t.projectId, t.cursor), uniqueIndex("artifactEvents_job_type_idx").on(t.jobId, t.type).where(sqlOp`${t.jobId} is not null`)]);

export const artifactEventReads = pgTable("artifactEventReads", {
  projectId: text("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  cursor: bigint("cursor", { mode: "bigint" }).notNull().default(sqlOp`0`),
}, (t) => [primaryKey({ columns: [t.projectId, t.userId] })]);

// No project/job FK: spend audit must survive deleting authored content.
export const artifactAttempts = pgTable("artifactAttempts", {
  attemptId: text("attemptId").primaryKey(), jobId: text("jobId").notNull(),
  payerId: text("payerId").notNull(), actorId: text("actorId").notNull(), projectId: text("projectId").notNull(),
  kind: text("kind").notNull(), model: text("model").notNull(), centicredits: integer("centicredits").notNull(),
  receipt: jsonb("receipt"), ledgerId: text("ledgerId"), createdAt: timestamp("createdAt", {withTimezone:true}).notNull().defaultNow(),
}, (t) => [index("artifactAttempts_job_idx").on(t.jobId), check("artifactAttempts_price_check",sqlOp`${t.centicredits} >= 0`)]);
export const artifactProjectControls=pgTable("artifactProjectControls",{
  projectId:text("projectId").primaryKey().references(()=>projects.id,{onDelete:"cascade"}),
  paused:boolean("paused").notNull().default(false),
  liveRefreshNotBefore:timestamp("liveRefreshNotBefore",{withTimezone:true}).notNull().defaultNow(),
});
export const artifactPreviewTickets=pgTable("artifactPreviewTickets",{
  hash:text("hash").primaryKey(),publicId:text("publicId").notNull(),kind:text("kind").notNull(),
  actorId:text("actorId").notNull().references(()=>users.id,{onDelete:"cascade"}),ownerId:text("ownerId").notNull(),
  projectId:text("projectId").notNull().references(()=>projects.id,{onDelete:"cascade"}),artifactId:text("artifactId").notNull(),
  revision:integer("revision").notNull(),outputIndex:integer("outputIndex").notNull(),outputHash:text("outputHash").notNull(),
  expiresAt:timestamp("expiresAt",{withTimezone:true}).notNull(),
},t=>[foreignKey({columns:[t.artifactId,t.revision],foreignColumns:[artifactRevisions.artifactId,artifactRevisions.revision]}).onDelete("cascade"),index("artifactPreviewTickets_expiry_idx").on(t.expiresAt),check("artifactPreviewTickets_kind_check",sqlOp`${t.kind} in ('grant','session')`)]);
export const artifactSettlements = pgTable("artifactSettlements", {
  jobId: text("jobId").primaryKey(), attemptId: text("attemptId").notNull().unique(), ledgerId: text("ledgerId").notNull().unique(),
  chargedCenticredits: integer("chargedCenticredits").notNull(), createdAt: timestamp("createdAt", {withTimezone:true}).notNull().defaultNow(),
}, (t) => [check("artifactSettlements_price_check",sqlOp`${t.chargedCenticredits} >= 0`)]);

// Intentionally no FK: delete private blobs even after project cascade.
export const artifactObjectGarbage = pgTable("artifactObjectGarbage", {
  key: text("key").primaryKey(),
  artifactId: text("artifactId").notNull(),
  revision: integer("revision").notNull(),
  jobId: text("jobId").notNull(),
  fencingToken: text("fencingToken").notNull(),
  notBefore: timestamp("notBefore", { withTimezone: true }).notNull().default(sqlOp`now()+interval '1 hour'`),
}, (t) => [index("artifactObjectGarbage_due_idx").on(t.notBefore)]);

// LEN'S MCP CONNECTORS (spec local 2026-11-06-conectores-mcp). Keep in step with scripts/mcp-connectors-migrate-sql.ts.
/** ~/.len/mcp.json of a person (DeepSeek's `servers` map) and which entries they approved, by fingerprint. */
export const personMcpConfigs = pgTable("personMcpConfigs", {
  personId: text("personId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  approved: jsonb("approved").$type<Record<string, string>>().notNull().default({}),
  version: integer("version").notNull().default(0),
  updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
});

/** A person's named keys (`${credential:NAME}`), encrypted with lib/integrations/crypto.ts. Never shown, never in a file. */
export const personCredentials = pgTable(
  "personCredentials",
  {
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    value: text("value").notNull(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.name] })],
);

/** Each connector's last good list (what a turn declares), its instructions and status — DeepSeek's live generation. */
export const personMcpServerState = pgTable(
  "personMcpServerState",
  {
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    serverName: text("serverName").notNull(),
    fingerprint: text("fingerprint").notNull(),
    tools: jsonb("tools").$type<import("@/lib/mcp-connectors/names").ReviewedTool[]>().notNull().default([]),
    instructions: text("instructions").notNull().default(""),
    hasResources: boolean("hasResources").notNull().default(false),
    listedAt: timestamp("listedAt", { mode: "date", withTimezone: true }),
    status: text("status").$type<"connected" | "failed" | "waiting-credentials" | "needs-auth">().notNull(),
    /** Redacted: never a credential value. */
    error: text("error"),
    /** The server said its list changed, or a call met a tool it no longer has: re-list outside the next turn. */
    stale: boolean("stale").notNull().default(false),
    /** Consecutive failed mounts: DeepSeek's reconnect budget (delays doubling 500 ms → 30 s, 10 attempts). */
    failures: integer("failures").notNull().default(0),
    attemptedAt: timestamp("attemptedAt", { mode: "date", withTimezone: true }),
    // What a `needs-auth` server tells the person and Len (spec local 2026-11-17-oauth-de-conectores-mcp, §5.4, §5.5):
    // the authorization server it asked for, why it needs signing in again, and the scope it asked for. Null otherwise.
    authIssuer: text("authIssuer"),
    authReason: text("authReason").$type<import("@/lib/mcp-connectors/oauth/provider").SignInReason>(),
    authScope: text("authScope"),
  },
  (t) => [primaryKey({ columns: [t.personId, t.serverName] })],
);

// OAUTH OF THE CONNECTORS (spec local 2026-11-17-oauth-de-conectores-mcp, §5.3, §5.4). Keep in step with
// scripts/mcp-connectors-migrate-sql.ts.
/** A person's sign-in to one connector: the OAuth client and its tokens, both encrypted with lib/integrations/crypto.ts.
 *  Bound to the server's URL and to the authorization server's issuer: if either changes, the row is not used. */
export const personMcpOAuth = pgTable(
  "personMcpOAuth",
  {
    personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
    serverName: text("serverName").notNull(),
    serverUrl: text("serverUrl").notNull(),
    issuer: text("issuer").notNull(),
    /** Encrypted JSON: the SDK's StoredOAuthClientInformation (client id, and its secret when it has one). */
    clientInfo: text("clientInfo").notNull(),
    /** Encrypted JSON: the SDK's StoredOAuthTokens. Null until the person finishes signing in, and after a failed refresh. */
    tokens: text("tokens"),
    /** The fingerprint of the entry the person approved and signed in with (config.ts `entryFingerprint`): the connection
     *  is used only with an entry of that very fingerprint. Null (a row from before it was kept) is bound to no entry. */
    fingerprint: text("fingerprint"),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.serverName] })],
);

/** A sign-in in progress: the `state` the provider sends back, one use, ten minutes, tied to the person, the server, the
 *  entry's fingerprint and the issuer. The PKCE `code_verifier` is encrypted. */
export const personMcpOAuthFlows = pgTable("personMcpOAuthFlows", {
  state: text("state").primaryKey(),
  personId: text("personId").notNull().references(() => users.id, { onDelete: "cascade" }),
  serverName: text("serverName").notNull(),
  fingerprint: text("fingerprint").notNull(),
  issuer: text("issuer").notNull(),
  codeVerifier: text("codeVerifier").notNull(),
  scope: text("scope"),
  expiresAt: timestamp("expiresAt", { mode: "date", withTimezone: true }).notNull(),
  /** Set by the one take that wins (compare-and-swap); an expired flow is spent the same way. */
  usedAt: timestamp("usedAt", { mode: "date", withTimezone: true }),
  /** Where the sign-in was started (final review F5): "web" (the workspace's session) or "phone" (the app's key). A web
   *  flow comes back only to a browser signed in as its person; a phone flow's tokens wait for that person's yes. */
  startedFrom: text("startedFrom").notNull().default("web"),
  /** Encrypted JSON: the tokens of a phone flow that came back to a browser with no session — NOT a connection yet, used by
   *  nothing until the person confirms on the way-back page. Gone at the confirm, the «not me», or when the flow expires. */
  heldTokens: text("heldTokens"),
  /** SHA-256 (hex) of the one-time token the way-back page's form carries to confirm or discard the held tokens. */
  confirmHash: text("confirmHash"),
});

// EDGE A/B TESTING (Plan 3). Keep in step with scripts/ab-testing-migrate-sql.ts.
export const abExperiments = pgTable(
  "abExperiments",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    assistantId: text("assistantId").references(() => assistants.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    hypothesis: text("hypothesis"),
    targetPath: text("targetPath").notNull().default("/"),
    includeLocales: boolean("includeLocales").notNull().default(false),
    primaryMetric: text("primaryMetric")
      .$type<import("@/lib/ab/types").AbPrimaryMetric>()
      .notNull()
      .default("conversion_any"),
    splitBps: integer("splitBps").notNull().default(5000),
    salt: text("salt").notNull(),
    status: text("status")
      .$type<import("@/lib/ab/types").AbExperimentStatus>()
      .notNull()
      .default("draft"),
    decisionStatus: text("decisionStatus")
      .$type<import("@/lib/ab/types").AbDecisionStatus>()
      .notNull()
      .default("none"),
    /** What `decisionStatus` was when a decision claimed it (`applying`): a failed or interrupted decision gives it back. */
    decisionPrevStatus: text("decisionPrevStatus").$type<import("@/lib/ab/types").AbDecisionStatus>(),
    /** The claim's own token: the decision that holds it refreshes `decisionLockedAt` with it and writes its close fenced on it,
     *  so a lock the sweep gave back (and someone else took) can't be written over by the decision that lost it. */
    decisionLockToken: text("decisionLockToken"),
    /** When the current `applying` claim was made, refreshed every minute while it runs: one not refreshed for ten minutes is
     *  a decision that died. */
    decisionLockedAt: timestamp("decisionLockedAt", { mode: "date", withTimezone: true }),
    copyProjectId: text("copyProjectId"),
    branch: text("branch"),
    baseCommitOid: text("baseCommitOid"),
    variantBCommitOid: text("variantBCommitOid"),
    bringState: text("bringState").$type<import("@/lib/ab/types").AbBringRowState>(),
    controlReleaseSha: text("controlReleaseSha"),
    experimentReleaseSha: text("experimentReleaseSha"),
    promotedReleaseSha: text("promotedReleaseSha"),
    winnerVariant: text("winnerVariant").$type<import("@/lib/ab/types").AbVariant>(),
    metricsSnapshot: jsonb("metricsSnapshot").$type<import("@/lib/ab/types").AbMetricsSnapshot>(),
    startedAt: timestamp("startedAt", { mode: "date", withTimezone: true }),
    minEndAt: timestamp("minEndAt", { mode: "date", withTimezone: true }),
    snoozeUntil: timestamp("snoozeUntil", { mode: "date", withTimezone: true }),
    /** The asset paths Variant B overrides (the manifest's `overrides`): the edge cache keeps them up to 30 days, so every end of
     *  the experiment purges them (edge review). Set at the launch and by a re-emit. */
    overridePaths: jsonb("overridePaths").$type<string[]>(),
    /** THIS experiment's hard stop, when «Seguir probando» moved it past the global 21 days; null = the default. */
    maxEndAt: timestamp("maxEndAt", { mode: "date", withTimezone: true }),
    endedAt: timestamp("endedAt", { mode: "date", withTimezone: true }),
    evaluatedAt: timestamp("evaluatedAt", { mode: "date", withTimezone: true }),
    notifiedAt: timestamp("notifiedAt", { mode: "date", withTimezone: true }),
    decidedAt: timestamp("decidedAt", { mode: "date", withTimezone: true }),
    decidedBy: text("decidedBy"),
    createdBy: text("createdBy").notNull(),
    createdAt: timestamp("createdAt", { mode: "date", withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date", withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Both partial unique indexes are created by scripts/ab-testing-migrate-sql.ts: one live/draft experiment per page, and
    // ONE live experiment per project (the release carries one manifest).
    uniqueIndex("abExperiments_active_target_idx")
      .on(t.projectId, t.targetPath)
      .where(sqlOp`"status" in ('draft', 'running', 'winner_ready', 'inconclusive')`),
    uniqueIndex("abExperiments_one_live_per_project_idx")
      .on(t.projectId)
      .where(sqlOp`"status" in ('running', 'winner_ready', 'inconclusive')`),
  ],
);

export const abExperimentDaily = pgTable(
  "abExperimentDaily",
  {
    experimentId: text("experimentId")
      .notNull()
      .references(() => abExperiments.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    variant: text("variant").$type<import("@/lib/ab/types").AbVariant>().notNull(),
    views: integer("views").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    conversions: integer("conversions").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.experimentId, t.day, t.variant] })],
);

// THE FREE LEN (spec local 2026-12-30-len-mini-propuesta, lib/agent/free-len/): what each person has spent in their five
// hours and their week, and everybody each UTC day, in micro-dollars. SQL in scripts/free-len-migrate-sql.ts.
export const freeLenUsage = pgTable("freeLenUsage", {
  userId: text("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  windowStartedAt: timestamp("windowStartedAt", { withTimezone: true }).notNull(),
  windowMicroUsd: bigint("windowMicroUsd", { mode: "number" }).notNull().default(0),
  weekStartedAt: timestamp("weekStartedAt", { withTimezone: true }).notNull(),
  weekMicroUsd: bigint("weekMicroUsd", { mode: "number" }).notNull().default(0),
  /** The last free turn: at boot it says a box left by a dead turn was a free one's. */
  runningTurnId: text("runningTurnId"),
}, (t) => [index("freeLenUsage_runningTurnId_idx").on(t.runningTurnId)]);

export const freeLenDays = pgTable("freeLenDays", {
  day: text("day").primaryKey(),
  microUsd: bigint("microUsd", { mode: "number" }).notNull().default(0),
});
