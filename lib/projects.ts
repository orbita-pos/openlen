import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, sql as sqlOp, type SQL } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import type {
  Degradation,
  ProjectData,
  ProjectSettings,
  SitePage,
  StoredChatTurn,
} from "@/lib/projects/types";
import { getUserPlan } from "@/lib/limits";
import { subdomainLimitForPlan } from "@/lib/subdomain/limits";
import { validateSubdomain } from "@/lib/subdomain/validate";
import {
  publishToDir,
  unpublishDir,
  rollbackToSha,
  readRelease,
  ReleaseNotFoundError,
} from "@/lib/publish/filesystem";
import { purgeSubdomain } from "@/lib/publish/cache-purge";
import { entornoPublicoDeLaApp } from "@/lib/apps/entorno";
import { envVarsFor } from "@/lib/apps/env/store";
import { envHashOf } from "@/lib/apps/env/hash";
import { dropPageDatabases, pageDatabaseScopes } from "@/lib/backend/teardown";
import { killSandboxOfDeletedProject, sandboxOfProject } from "@/lib/agent/sandbox/reaper";
import { backupReleaseToR2 } from "@/lib/publish/backup-r2";
import { createVersion } from "@/lib/projects/versions";
import { copyFolderForDuplicate, listProjectFiles } from "@/lib/backend/files";
import { folderFingerprint } from "@/lib/projects/files-hash";
import { actualizarData } from "@/lib/projects/escribir-data";
import { getChatMessages } from "@/lib/projects/chat";
import { findFallbackChat } from "@/lib/agent-chats/store";
import { titleFromHtml, UNTITLED_PROJECT_TITLE } from "@/lib/projects/titulo-del-html";
import { isBlankProject } from "@/lib/projects/blank";
import {
  pageEdgePaths,
  pagesForPublish,
  sitePagesFingerprintInput,
  splitPagesForPublish,
} from "@/lib/projects/site-pages";
import { abTestingEnabled } from "@/lib/ab/enabled";
import { prebakeVariantB } from "@/lib/ab/prebake";
import { assistantsEnabled } from "@/lib/assistants/enabled";
import { knowledgeOfScreens, rememberWhatWasPublished } from "@/lib/assistants/knowledge";
import { rehomeAssistantsOf } from "@/lib/assistants/projects";
import { isSpaceData } from "@/lib/space/types";
import { assistantOfProject, switchOldAssistantOff } from "@/lib/assistants/store";
import { assistantBakeOf } from "@/lib/assistants/visitor/bake";
import { publicDataOf } from "@/lib/assistants/visitor/public-data";
import { assistantOnPage, forgetWhatWasPublished, saveKnowledge, saveScreens } from "@/lib/assistants/visitor/store";
import { ensurePageMeta } from "@/lib/publish/ensure-page-meta";
import { ensureSocialOgImage } from "@/lib/branding/social-image";
import { resolveProjectLogo } from "@/lib/branding/resolve-project-logo";
import { renderProjectThumbnail } from "@/lib/projects/thumbnail";
import { scheduleDraftThumbnail } from "@/lib/projects/thumbnail-jobs";
import { needsDraftThumbnail, draftEnvVersionSql } from "@/lib/projects/thumbnail-state";
import { runFlightCheck } from "@/lib/publish/flight-check";
import { localizeForPublish } from "@/lib/publish/localize";
import { detectHtmlLang } from "@/lib/publish/language-cluster";
import { isPublishLocale } from "@/lib/publish/publish-locales";
import { pageMetaFor } from "@/lib/publish/page-meta-intent";
// Vivían aquí dentro, privadas. Se mudan a un módulo propio el 2026-09-17 para
// que `lib/community/store.ts` las use TAL CUAL en vez de hacerse su propia
// copia: Explore devolvía la columna cruda y las 24 tarjetas salían al dominio
// viejo y sin esquema — 404. Ver el porqué entero ahí.
import { deployUrlFor, publishBaseHost } from "@/lib/publish/deploy-url";

// ─────────────────────────────────────────────────────────────────────────────
// Project persistence helpers.
//
// Kept in a single module so every creation path and the listing pages
// derive title, tags, and thumbnail the same way. Nothing
// here touches auth — callers must verify ownership before passing a userId.
// ─────────────────────────────────────────────────────────────────────────────

export type ProjectStatus = "draft" | "published" | "archived";

/** Community listing axis (schema.projects.visibility — plain text column,
 *  so DB reads come back as `string`; narrow with asVisibility below).
 *  'private' = not listed anywhere; 'public' = shown in /explore + the
 *  owner's /@handle; 'hidden' = pulled by an admin (owner keeps the
 *  project, it just stops listing — the owner can't toggle back). */
export type ProjectVisibility = "public" | "private" | "hidden";

/** Stable fingerprint of the site pages as they'd publish (slug-sorted,
 *  empty-html pages excluded — mirrors pagesForPublish). "" = zero pages.
 *  Stored as projects.publishedPagesHash at publish; compared at read time
 *  so the "unpublished changes" pill lights on subpage edits too. Members
 *  gating folds in via sitePagesFingerprintInput — byte-identical to the
 *  legacy slug/html stream when nothing is gated, so stored hashes from
 *  pre-members publishes stay valid. */
export function hashSitePages(data: ProjectData | null | undefined): string {
  const parts = sitePagesFingerprintInput(data);
  if (parts.length === 0) return "";
  const h = createHash("sha256");
  for (const part of parts) h.update(part, "utf8");
  return h.digest("hex").slice(0, 16);
}

/** JSON con las claves ORDENADAS. settings-patch construye sus objetos con
 *  spreads, así que el orden de inserción varía entre escrituras; sin ordenar,
 *  un patch que no cambia nada movería la huella y encendería la píldora sin
 *  motivo. */
function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(",")}}`;
}

/** Stable fingerprint of the home document AS AUTHORED — the counterpart to
 *  hashSitePages for `data.html`. Stored as projects.publishedHomeHash.
 *
 *  Incluye los AJUSTES además del html: el bake los lee (el tema de Colecciones,
 *  la moderación de Comentarios, el número de WhatsApp…), así que cambiarlos
 *  altera la página publicada aunque el html no se mueva un byte. Con la
 *  comparación vieja esto quedaba tapado —la píldora estaba encendida siempre—;
 *  al volverse exacta para el html, un cambio de ajuste sin esto sería un FALSO
 *  NEGATIVO: «no tienes cambios» sobre una página que sí los tiene. Se meten
 *  TODOS los ajustes, incluso los que no hornean: sobre-reportar es el fallo
 *  seguro. */
export function hashHomeDoc(html: string, settings?: ProjectSettings | null): string {
  return createHash("sha256")
    .update(html, "utf8")
    // Separador NUL: no puede aparecer en el html ni en el JSON, así que
    // ningún par (html, ajustes) distinto puede colisionar por concatenación.
    .update("\u0000", "utf8")
    .update(stableStringify(settings ?? {}), "utf8")
    .digest("hex")
    .slice(0, 16);
}

/** The drift comparison both read paths share: the home fingerprint, plus the
 *  pages fingerprint when the publish recorded one (NULL = legacy publish or
 *  post-rollback — pages are skipped, so old rows can't false-positive).
 *
 *  The home check used to be `publishedHtml !== currentHtml`, which compared
 *  the SERVED bytes against the AUTHORED source — publish runs ensurePageMeta
 *  + ensureSocialOgImage before storing, so the two never matched and the pill
 *  was lit on every published page forever. publishedHomeHash fixes that by
 *  fingerprinting the source. Rows published before it exists keep the legacy
 *  comparison: it over-reports (the old bug), but never UNDER-reports, so a
 *  real edit can't hide. Their next publish writes the hash and heals them. */
export function computeUnpublishedChanges(row: {
  subdomain: string | null;
  /** La fecha es lo que hace «publicado» en toda la app, y es la razón de que
   *  esta función la pida: sin ella no puede distinguir «nunca publicado» de
   *  «publicado y sin nada con que comparar». Ver el guard de abajo. */
  publishedAt: Date | null;
  publishedHtml: string | null;
  publishedHomeHash: string | null;
  publishedPagesHash: string | null;
  /** LA CARPETA (pieza 9 de Len 2.5): la huella de sus ficheros publicables
   *  ahora y en la última publicación (`folderFingerprint`). Ausentes = nulas. */
  filesHash?: string | null;
  publishedFilesHash?: string | null;
  /** LAS VARIABLES DE ENTORNO (spec local 2026-10-10): la huella de las de
   *  producción ahora y en la última publicación. Ausentes = nulas. */
  envHash?: string | null;
  publishedEnvHash?: string | null;
  data: ProjectData | null;
  currentHtml: string;
}): boolean {
  if (row.subdomain === null) return false;
  // LA CARPETA: un `js/app.js` cambiado es un cambio sin publicar aunque
  // ninguna página se mueva. Sin carpeta, las dos son nulas y nada cambia.
  // Va antes que la fecha: con huellas distintas hay deriva demostrada.
  if ((row.filesHash ?? null) !== (row.publishedFilesHash ?? null) && row.publishedAt !== null) return true;
  // LAS VARIABLES: una de producción cambiada (o borrada) tras publicar va
  // dentro del paquete de la release de antes. Las de borrador no cuentan.
  if ((row.envHash ?? null) !== (row.publishedEnvHash ?? null) && row.publishedAt !== null) return true;
  // 🔴 SIN HUELLA, LO QUE MANDA ES LA FECHA. `publishedHtml` nulo significa una
  // de dos cosas, y no dan la misma respuesta:
  //
  //  · sin `publishedAt` ⇒ nunca se publicó. No hay deriva que enseñar.
  //  · con `publishedAt` ⇒ la fila DICE publicada y no trae con qué comparar.
  //    La deriva no se puede probar, y `false` aquí era caer al lado MALO:
  //    `publicado` se deriva de `publishedAt` (`summarizeProjectState`), así
  //    que Len decía «publicado y al día» y la franja «sin cambios» sobre algo
  //    que nadie puede comprobar. Se sobre-reporta, que es el mismo fallo
  //    seguro que ya eligió la vuelta atrás de `publishProject`.
  //
  // El estado no existe hoy —medido el 2026-09-17: 0 filas de 36 publicadas en
  // producción, 0 de 40 en el dev— y cuesta una línea dejarlo cerrado.
  if (row.publishedHtml === null) return row.publishedAt !== null;
  if (row.publishedHomeHash !== null) {
    if (hashHomeDoc(row.currentHtml, row.data?.settings) !== row.publishedHomeHash) return true;
  } else if (row.publishedHtml !== row.currentHtml) {
    return true;
  }
  if (row.publishedPagesHash === null) return false;
  return hashSitePages(row.data) !== row.publishedPagesHash;
}

/** `hasUnpublishedChanges` de UN proyecto, leído ahora mismo de la fila.
 *
 *  Para quien acaba de escribir y necesita saber si la página publicada ya lo
 *  refleja sin cargar el proyecto entero: `toggle_module` de Len, que antes
 *  decía «ya responde a los visitantes» mientras la franja de la Bandeja decía
 *  «cuando publiques». Es la MISMA decisión que pinta esa franja
 *  (`computeUnpublishedChanges` sobre el html CRUDO, igual que `getProject`),
 *  así que los dos no pueden contradecirse. Sin fila ⇒ `false`. */
export async function leerCambiosSinPublicar(projectId: string, userId: string): Promise<boolean> {
  const rows = await db
    .select({
      subdomain: schema.projects.subdomain,
      publishedAt: schema.projects.publishedAt,
      publishedHtml: schema.projects.publishedHtml,
      publishedHomeHash: schema.projects.publishedHomeHash,
      publishedPagesHash: schema.projects.publishedPagesHash,
      filesHash: schema.projects.filesHash,
      publishedFilesHash: schema.projects.publishedFilesHash,
      envHash: schema.projects.envHash,
      publishedEnvHash: schema.projects.publishedEnvHash,
      data: schema.projects.data,
    })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) return false;
  return computeUnpublishedChanges({ ...row, currentHtml: row.data?.html ?? "" });
}

export interface ProjectSummary {
  id: string;
  title: string;
  status: ProjectStatus;
  visibility: ProjectVisibility;
  tags: string[];
  deployUrl: string | null;
  thumbnailUrl: string | null;
  /** A background draft capture is pending; the list refreshes only its image. */
  thumbnailPending?: boolean;
  /** Per-project favicon / brand mark. Null when the user hasn't set one
   *  and no <link rel="icon"> was auto-extracted from the HTML at publish. */
  logoUrl: string | null;
  subdomain: string | null;
  publishedAt: Date | null;
  hasUnpublishedChanges: boolean;
  sectionCount: number;
  /** Sin portada, sin páginas y sin conversación (`lib/projects/blank.ts`). */
  isBlank: boolean;
  /** Results-loop stats (visits/clicks/leads in a recent window). Populated by
   *  the /projects + /business pages, not by listProjects itself. */
  stats?: { views: number; clicks: number; leads: number };
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectFull extends ProjectSummary {
  userId: string;
  brief: string;
  /** Per-project AI context surfaced in the Brief sidebar tab. Prepended
   *  to every chat prompt by `/api/templates/ai-design`. */
  userBrief: string | null;
  data: ProjectData;
  /** Persisted Chat-tab transcript — seeds the chat on load. Empty array
   *  when the project has never been chatted (column NULL). */
  chatHistory: StoredChatTurn[];
  /** The Len chat `chatHistory` is of: the one a person wrote in last, or null if none yet (spec local
   *  2026-11-28-varios-chats-como-claude-code). */
  chatId: string | null;
}

/** Cheap section count for the project-list cards — counts <section> tags. */
function countSections(html: string): number {
  const m = html.match(/<section[\s>]/gi);
  return m ? m.length : 0;
}

function asStatus(raw: string): ProjectStatus {
  if (raw === "published" || raw === "archived" || raw === "draft") return raw;
  return "draft";
}

function asVisibility(raw: string): ProjectVisibility {
  if (raw === "public" || raw === "hidden") return raw;
  return "private";
}

export interface CreateProjectInput {
  // ⚰️ Aquí se documentaba el JavaScript que capturaba la creación, que sólo
  // pasaba `/api/generate` (retirada con Crear el 2026-10-06); el campo ya no
  // existía.
  /** Publish-ready HTML — the project's source of truth. */
  html: string;
  /** The brief the page was generated from — stored on the `brief` column
   *  for the projects list and the Brief sidebar tab. */
  brief: string;
  /** Explicit project title. Falls back to the HTML <title>, then a brief
   *  snippet. */
  title?: string;
  /** The brand logo to seed as the project's logo (inspector default / card
   *  badge / OG). Optional — null/omitted leaves it unset. */
  logoUrl?: string | null;
  /** Initial module settings (the AI→módulos bridge sets settings.bookings /
   *  settings.collections when the generated page carries their placeholder). */
  settings?: ProjectSettings;
  /** What the page lost on the way in. Omitted when nothing was lost — a row
   *  with nothing to say has to read the same as one written before this
   *  existed, or every pre-feature project starts claiming a clean bill of
   *  health it was never given. */
  degradations?: Degradation[];
  /** Las páginas del sitio además de la portada.
   *
   *  Las escribe Len (un `Write` a `/<slug>/index.html`) o el panel de
   *  páginas. Hasta el 2026-10-06 también las ponía `/api/generate` cuando el
   *  modelo declaraba más de una página en su navegación; se fue con Crear.
   *  Pegar HTML, clonar una plantilla o sembrar comunidad no traen ninguna, y
   *  la clave ni siquiera aparece en `data` — que es como se lee un proyecto
   *  escrito antes de que esto existiera. */
  pages?: Record<string, SitePage>;
}

export async function createProject(
  userId: string,
  input: CreateProjectInput,
): Promise<string> {
  const id = crypto.randomUUID();
  const title =
    input.title?.trim() ||
    titleFromHtml(input.html) ||
    input.brief.slice(0, 60).trim() ||
    UNTITLED_PROJECT_TITLE;
  await db.insert(schema.projects).values({
    id,
    userId,
    title,
    brief: input.brief,
    thumbnailUrl: null,
    tags: [],
    status: "draft",
    logoUrl: input.logoUrl ?? null,
    data: {
      html: input.html,
      ...(input.pages && Object.keys(input.pages).length ? { pages: input.pages } : {}),
      ...(input.settings ? { settings: input.settings } : {}),
      ...(input.degradations?.length ? { degradations: input.degradations } : {}),
    },
  });
  // Render a card thumbnail in the background so the project doesn't show the
  // placeholder icon in /projects. Fire-and-forget: never delays the create
  // response, never fails it. (Paste + template clones render/inherit in their
  // own routes.) Una página vacía no tiene miniatura que pintar.
  if (input.html.trim()) void renderProjectThumbnail({ projectId: id, html: input.html });
  return id;
}

/**
 * EL PROYECTO EN BLANCO del usuario, o uno nuevo si no tiene — como «New
 * Session» de DeepSeek, que toma el primer blanco que hay antes de crear otro.
 * Dos pestañas a la vez pueden crear dos: no rompe nada, el sobrante no sale
 * en la lista y se reutilizará la próxima vez.
 */
export async function findOrCreateBlankProject(userId: string): Promise<string> {
  const p = schema.projects;
  const [existing] = await db
    .select({ id: p.id })
    .from(p)
    .where(
      and(
        eq(p.userId, userId),
        // Never the person's space (spec local 2026-11-19-agentes-para-todos, §6.2): it is empty until an agent writes.
        sqlOp`(${p.data}->'space') is null`,
        sqlOp`coalesce(btrim(${p.data}->>'html'), '') = ''`,
        sqlOp`coalesce(${p.data}->'pages', '{}'::jsonb) = '{}'::jsonb`,
        sqlOp`not exists (select 1 from ${schema.projectChatMessages} m where m."projectId" = ${p}."id")`,
        // Never one an agent started for a request (spec local 2026-11-21-agente-sigue-su-proyecto): it is empty until
        // Len's turn writes — and may stay so — but it is that request's, and the agent follows it by id.
        sqlOp`not exists (select 1 from ${schema.assistantStartedProjects} s where s."projectId" = ${p}."id")`,
      ),
    )
    .orderBy(desc(p.updatedAt))
    .limit(1);
  if (existing) return existing.id;
  return createProject(userId, { brief: "", html: "" });
}

/**
 * EL TÍTULO DEL PROYECTO, del `<title>` de su portada — lo que Crear hacía al
 * guardar (`createProject` → `titleFromHtml`) y `persistPage` no hace nunca.
 * Sólo pisa el de RELLENO: el `WHERE` lo garantiza en la misma sentencia, así
 * que un nombre que el dueño haya puesto no se toca ni en una carrera.
 * No lanza: un título es un detalle, no puede tumbar un guardado.
 */
export async function adoptPlaceholderTitle(projectId: string, userId: string, homeHtml: string): Promise<void> {
  const title = titleFromHtml(homeHtml);
  if (!title) return;
  try {
    await db
      .update(schema.projects)
      .set({ title })
      .where(
        and(
          eq(schema.projects.id, projectId),
          eq(schema.projects.userId, userId),
          eq(schema.projects.title, UNTITLED_PROJECT_TITLE),
        ),
      );
  } catch (err) {
    console.warn("[projects] no se pudo adoptar el título", err);
  }
}

export async function listProjects(userId: string): Promise<ProjectSummary[]> {
  return resumenesDe(eq(schema.projects.userId, userId));
}

/** Los resúmenes de unos proyectos por su id (los compartidos contigo:
 *  lib/projects/miembros.ts → `proyectosCompartidos`). */
export async function listProjectsByIds(ids: readonly string[]): Promise<ProjectSummary[]> {
  if (ids.length === 0) return [];
  return resumenesDe(inArray(schema.projects.id, [...ids]));
}

async function resumenesDe(donde: SQL): Promise<ProjectSummary[]> {
  const rows = await db
    .select({
      id: schema.projects.id,
      title: schema.projects.title,
      status: schema.projects.status,
      visibility: schema.projects.visibility,
      tags: schema.projects.tags,
      deployUrl: schema.projects.deployUrl,
      thumbnailUrl: schema.projects.thumbnailUrl,
      logoUrl: schema.projects.logoUrl,
      subdomain: schema.projects.subdomain,
      publishedAt: schema.projects.publishedAt,
      publishedHtml: schema.projects.publishedHtml,
      publishedHomeHash: schema.projects.publishedHomeHash,
      publishedPagesHash: schema.projects.publishedPagesHash,
      filesHash: schema.projects.filesHash,
      publishedFilesHash: schema.projects.publishedFilesHash,
      envHash: schema.projects.envHash,
      publishedEnvHash: schema.projects.publishedEnvHash,
      data: schema.projects.data,
      // ¿Tiene conversación? Basta con saber si hay una fila: para estar en
      // blanco (`isBlankProject`) no puede haber ninguna.
      // ⚠️ `${schema.projects}."id"` y no `${schema.projects.id}`: dentro de un
      // campo del `select`, Drizzle escribe la columna SIN tabla (`"id"`), y en
      // la subconsulta `"id"` es el de la fila del chat. Medido: salía siempre
      // «sin conversación».
      hasChat: sqlOp<boolean>`exists (select 1 from ${schema.projectChatMessages} m where m."projectId" = ${schema.projects}."id")`,
      draftEnvVersion: draftEnvVersionSql(sqlOp`${schema.projects}."id"`),
      createdAt: schema.projects.createdAt,
      updatedAt: schema.projects.updatedAt,
    })
    .from(schema.projects)
    // Never the hidden working copy of a Len Watch fix (spec local 2026-10-30-len-watch, §5.5).
    // Nor the person's space, the hidden home of their agents (spec local 2026-11-19-agentes-para-todos, §6.2).
    .where(and(donde, isNull(schema.projects.parentProjectId), sqlOp`(${schema.projects.data}->'space') is null`))
    .orderBy(desc(schema.projects.updatedAt))
    .limit(200);

  return rows.map((row) => {
    // Prefer the subdomain-derived URL; fall back to the legacy column for
    // any rows pre-Session-11.
    const derivedDeploy = deployUrlFor(row.subdomain);
    const currentHtml = row.data?.html ?? "";
    const thumbnailPending = needsDraftThumbnail(row) && scheduleDraftThumbnail(row.id);
    return {
      id: row.id,
      title: row.title,
      status: asStatus(row.status),
      visibility: asVisibility(row.visibility),
      tags: row.tags,
      deployUrl: derivedDeploy ?? row.deployUrl,
      thumbnailUrl: row.thumbnailUrl,
      thumbnailPending,
      logoUrl: row.logoUrl,
      subdomain: row.subdomain,
      publishedAt: row.publishedAt,
      hasUnpublishedChanges: computeUnpublishedChanges({ ...row, currentHtml }),
      sectionCount: countSections(currentHtml),
      isBlank: isBlankProject({ html: currentHtml, pages: row.data?.pages, chatTurns: row.hasChat ? 1 : 0 }),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

export interface ProfilePageSummary {
  id: string;
  title: string;
  status: ProjectStatus;
  thumbnailUrl: string | null;
  subdomain: string | null;
  updatedAt: Date;
}

// ⚰️ Aquí vivía `listProjectsForProfile` —«Tus páginas» de la sección Mi
// negocio— y su tipo `ProfilePageSummary`. Se fueron con el perfil el
// 2026-08-31 junto con la página que los consumía.
export async function getProject(
  projectId: string,
  userId: string,
): Promise<ProjectFull | null> {
  const rows = await db
    .select()
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.id, projectId),
        eq(schema.projects.userId, userId),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  // Isolated on purpose: a chat-table schema drift must not take down the
  // whole workspace (F2's e2e proved getChatMessages throwing here 500s
  // every project load, chat or not). Fall back to an empty transcript and
  // keep serving the project — never swallow silently, always log.
  let chatHistory: StoredChatTurn[] = [];
  let chatId: string | null = null;
  try {
    chatId = (await findFallbackChat({ projectId, assistantId: null }))?.id ?? null;
    chatHistory = chatId ? await getChatMessages(projectId, { conversationId: chatId }) : [];
  } catch (err) {
    console.error("[getProject] chat history failed", err);
  }
  const derivedDeploy = deployUrlFor(row.subdomain);
  // ⚰️ La normalización AL CARGAR se retiró con la de la puerta (2026-09-04).
  //
  // Quitarla sólo en la puerta no habría servido de nada: esto corría en CADA
  // lectura del proyecto, así que la página del modelo volvía a salir
  // reescrita en cuanto alguien la abría. Una retirada a medias aquí es una
  // retirada falsa.
  //
  // `ensurePageMeta` se queda: completa el <head> —título y descripción—, que
  // es metadato del documento, no una decisión de diseño del modelo.
  const rawHtml = row.data?.html ?? "";
  const currentHtml = rawHtml
    ? ensurePageMeta(rawHtml, pageMetaFor({ provenance: "authored", title: row.title }))
    : "";
  const data: ProjectData =
    row.data && currentHtml !== rawHtml
      ? { ...row.data, html: currentHtml }
      : row.data;
  return {
    id: row.id,
    userId: row.userId,
    title: row.title,
    status: asStatus(row.status),
    visibility: asVisibility(row.visibility),
    tags: row.tags,
    deployUrl: derivedDeploy ?? row.deployUrl,
    brief: row.brief,
    userBrief: row.userBrief ?? null,
    thumbnailUrl: row.thumbnailUrl,
    logoUrl: row.logoUrl,
    subdomain: row.subdomain,
    publishedAt: row.publishedAt,
    // La deriva se mide contra el html CRUDO, no contra `currentHtml`: la
    // normalización de arriba es para servirle al cliente un documento
    // canónico, pero publishProject hashea `data.html` tal cual sale de la
    // BD. Comparar el normalizado dejaría la píldora encendida siempre —
    // justo el bug que publishedHomeHash vino a arreglar, reintroducido en
    // la única vista donde el usuario la ve.
    hasUnpublishedChanges: computeUnpublishedChanges({ ...row, currentHtml: rawHtml }),
    sectionCount: countSections(currentHtml),
    isBlank: isBlankProject({ html: rawHtml, pages: row.data?.pages, chatTurns: chatHistory.length }),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    data,
    chatHistory,
    chatId,
  };
}

/** A project's `data` without the space marker. */
function withoutSpace(data: ProjectData): ProjectData {
  if (!isSpaceData(data)) return data;
  const { space: _space, ...rest } = data;
  return rest;
}

/** The person's space with an agent living in it (spec local 2026-11-19-agentes-para-todos, §6.2). */
async function spaceHasAgents(projectId: string): Promise<boolean> {
  const [found] = await db
    .select({ id: schema.assistants.id })
    .from(schema.assistants)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.assistants.homeProjectId))
    .where(and(eq(schema.assistants.homeProjectId, projectId), sqlOp`(${schema.projects.data}->'space') is not null`))
    .limit(1);
  return Boolean(found);
}

export async function deleteProject(
  projectId: string,
  userId: string,
): Promise<boolean> {
  // If the project was published, the wildcard dir lives outside the DB —
  // best-effort wipe it before deleting the row.
  const existing = await db
    .select({ subdomain: schema.projects.subdomain, isSpace: sqlOp<boolean>`(${schema.projects.data}->'space') is not null` })
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.id, projectId),
        eq(schema.projects.userId, userId),
      ),
    )
    .limit(1);
  const sub = existing[0]?.subdomain;
  // THE PERSON'S SPACE (spec local 2026-11-19-agentes-para-todos, §6.2): not while an agent lives in it — deleting it
  // would take their agents and their conversations with it. Asked only of a space: any other project costs no query.
  if (existing[0]?.isSpace && (await spaceHasAgents(projectId))) {
    const { SpaceHasAgentsError } = await import("@/lib/space/errors");
    throw new SpaceHasAgentsError();
  }
  // La base de la página, si tiene: el `ref` ANTES de borrar (la fila se va en
  // cascada). Sin esto la base y su rol se quedaban en el clúster con las
  // cuentas de los visitantes dentro y sin dueño. Ver lib/backend/teardown.ts.
  const pageDbs = existing[0] ? await pageDatabaseScopes(projectId) : null;
  // Y la caja de la terminal real: su fila también se va en cascada.
  const sandboxId = existing[0] ? await sandboxOfProject(projectId) : null;
  // The person's own assistant whose home this is and who serves another project moves there with her conversation
  // (spec local 2026-11-06-asistente-propio, §4.5): she is the person's, not this project's. Fail-soft: deleting goes on.
  if (existing[0]) await rehomeAssistantsOf(projectId).catch((err: unknown) => console.warn("[assistants] couldn't move an assistant's home before deleting its project", err));

  const owned = and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId));
  // A SPACE IS DELETED ONLY WITHOUT AGENTS, checked WITH the delete (delivery 1 deferred it): its row is locked first, so
  // an agent being created there either is seen here (refused) or waits and fails its own insert — never gone with the
  // space in the cascade. Any other project deletes as before.
  const result = existing[0]?.isSpace
    ? await db.transaction(async (tx) => {
        await tx.select({ id: schema.projects.id }).from(schema.projects).where(owned).for("update");
        const [agent] = await tx.select({ id: schema.assistants.id }).from(schema.assistants).where(eq(schema.assistants.homeProjectId, projectId)).limit(1);
        if (agent) {
          const { SpaceHasAgentsError } = await import("@/lib/space/errors");
          throw new SpaceHasAgentsError();
        }
        return tx.delete(schema.projects).where(owned).returning({ id: schema.projects.id });
      })
    : await db.delete(schema.projects).where(owned).returning({ id: schema.projects.id });

  if (sub) {
    await unpublishDir(sub).catch(() => {
      // Leave the dir on disk; cleanup sweep eventually picks it up or an
      // operator can rm it. Surface the delete success either way.
    });
  }
  if (pageDbs && result.length > 0) await dropPageDatabases(pageDbs);
  // Sin esperar a E2B: borrar no depende de él, y un fallo sólo se apunta en el registro.
  if (sandboxId && result.length > 0) void killSandboxOfDeletedProject(sandboxId);
  return result.length > 0;
}

export async function renameProject(
  projectId: string,
  userId: string,
  title: string,
): Promise<boolean> {
  const result = await db
    .update(schema.projects)
    .set({ title, updatedAt: new Date() })
    .where(
      and(
        eq(schema.projects.id, projectId),
        eq(schema.projects.userId, userId),
      ),
    )
    .returning({ id: schema.projects.id });
  return result.length > 0;
}

// ⚰️ Aquí vivía `setProjectProfileId` —«mover esta página a otro negocio»—,
// que era lo ÚNICO que escribía `projects.profileId`. Retirado el 2026-08-31.
//
// La columna sigue en la tabla, ahora sin escritor: retirarla es una migración
// aparte que el dueño del repo todavía no ha aprobado.
export async function setProjectStatus(
  projectId: string,
  userId: string,
  status: ProjectStatus,
): Promise<boolean> {
  const result = await db
    .update(schema.projects)
    .set({ status, updatedAt: new Date() })
    .where(
      and(
        eq(schema.projects.id, projectId),
        eq(schema.projects.userId, userId),
      ),
    )
    .returning({ id: schema.projects.id });
  return result.length > 0;
}

export const USER_BRIEF_MAX = 12_000;
const LOGO_URL_MAX = 2000;

/** Persist the per-project logo URL. Pass null to clear it.
 *  Acceptable: an absolute http(s) URL (uploaded asset, paste-URL, default
 *  data URL) — validation is the caller's responsibility. */
/** Mark the ingestion-degradation notice as seen. A warning that reappears on
 *  every load is noise, and noise gets ignored — which is how we arrive back
 *  at silence through another door. The record itself STAYS for diagnosis;
 *  only the telling is dismissed. */
export async function dismissDegradations(
  projectId: string,
  userId: string,
): Promise<boolean> {
  // I4 — se lee y se escribe dentro de `actualizarData`, con el CAS sobre
  // `updatedAt`. Antes esto leía `data`, cambiaba UNA bandera y devolvía el blob
  // ENTERO tal y como lo había visto: si entre la lectura y la escritura el
  // dueño guardaba una edición, cerrar un aviso le borraba la página.
  const r = await actualizarData({
    projectId,
    userId,
    aplicar: (actual) => ({ ...actual, degradationsDismissed: true }),
  });
  return r.ok;
}

export async function setProjectLogoUrl(
  projectId: string,
  userId: string,
  logoUrl: string | null,
): Promise<boolean> {
  const value =
    logoUrl === null
      ? null
      : logoUrl.length > LOGO_URL_MAX
        ? logoUrl.slice(0, LOGO_URL_MAX)
        : logoUrl;
  const result = await db
    .update(schema.projects)
    .set({ logoUrl: value, updatedAt: new Date() })
    .where(
      and(
        eq(schema.projects.id, projectId),
        eq(schema.projects.userId, userId),
      ),
    )
    .returning({ id: schema.projects.id });
  return result.length > 0;
}

/** Persist the user-controlled project brief — the text that gets injected
 *  into every Chat tab prompt. Empty string clears it (stored as NULL). */
export async function setProjectUserBrief(
  projectId: string,
  userId: string,
  rawBrief: string,
): Promise<boolean> {
  const trimmed = rawBrief.slice(0, USER_BRIEF_MAX);
  const value = trimmed.trim().length === 0 ? null : trimmed;
  const result = await db
    .update(schema.projects)
    .set({ userBrief: value, updatedAt: new Date() })
    .where(
      and(
        eq(schema.projects.id, projectId),
        eq(schema.projects.userId, userId),
      ),
    )
    .returning({ id: schema.projects.id });
  return result.length > 0;
}

export async function duplicateProject(
  projectId: string,
  userId: string,
): Promise<string | null> {
  const existing = await getProject(projectId, userId);
  if (!existing) return null;
  const id = crypto.randomUUID();

  await db.insert(schema.projects).values({
    id,
    userId,
    title: `${existing.title} (copy)`,
    brief: existing.brief,
    status: "draft",
    tags: existing.tags,
    thumbnailUrl: existing.thumbnailUrl,
    deployUrl: null,
    // Don't carry forward the published subdomain — it's claimed by the
    // source project. The duplicate starts unpublished.
    subdomain: null,
    publishedAt: null,
    publishedHtml: null,
    // A copy of the person's space is an ordinary project: the space is one per person (spec local
    // 2026-11-19-agentes-para-todos, §6.2).
    data: withoutSpace(existing.data),
  });
  // LA CARPETA (pieza 9 de Len 2.5): duplicar copia tu carpeta entera. Si
  // falla, la copia ya existe: se dice en el log y sigue sin carpeta.
  await copyFolderForDuplicate(projectId, id).catch((err: unknown) => {
    console.warn(`[duplicate] no se copió la carpeta de ${projectId}`, err);
  });
  return id;
}

// ⚰️ Aquí vivía `reassignNullProjects`, que re-adoptaba las páginas huérfanas
// cuando se borraba un negocio. Sin negocios no hay orfandad: retirada el
// 2026-08-31.
// ─────────────────────────────────────────────────────────────────────────────
// Session 11 — publish flow.
// ─────────────────────────────────────────────────────────────────────────────

export class SubdomainInvalidError extends Error {
  constructor(public readonly reason: "invalid" | "reserved") {
    super(`subdomain ${reason}`);
    this.name = "SubdomainInvalidError";
  }
}
export class SubdomainTakenError extends Error {
  constructor() {
    super("subdomain taken");
    this.name = "SubdomainTakenError";
  }
}
export class SubdomainLimitError extends Error {
  constructor(public readonly limit: number) {
    super("subdomain limit reached");
    this.name = "SubdomainLimitError";
  }
}
export class ProjectNotFoundError extends Error {
  constructor() {
    super("project not found");
    this.name = "ProjectNotFoundError";
  }
}

interface PublishParams {
  projectId: string;
  userId: string;
  subdomain: string;
  /** Speak Every Language targets. When provided, persisted to
   *  data.settings.languages for future republishes; when absent, the
   *  stored setting drives this publish. */
  languages?: string[];
  /** Skip the post-publish Lighthouse flight check. Default false (normal
   *  Deploy runs it). Bulk republishes set this so a catalog-wide sweep
   *  doesn't queue N Chrome audits against the box's single flight-check slot. */
  skipFlightCheck?: boolean;
  /** System-only: skip the per-plan subdomain cap. Set ONLY by the Explore
   *  seed (lib/community/seed.ts) for the first-party @openlen showcase
   *  account, which legitimately owns more subdomains than any real tier
   *  allows. Never wired into the public publish route body. */
  bypassSubdomainLimit?: boolean;
  /** Qué hacer con los cambios de tablas del borrador (spec local 2026-10-09).
   *  Sin esto, `system`: nunca se aplica nada sin el dueño. Sólo la ruta de
   *  publicar del dueño pasa `owner`. */
  /** `skip`: a Len Watch branch (spec local 2026-10-30-len-watch, §5.5) — no data changes at all: the draft's
   *  migrations are the owner's, half done. */
  dataChanges?: { mode: "owner" | "system" | "skip"; confirmFingerprint?: string; copyDraftData?: boolean };
  /** Las Edge Functions (spec local 2026-10-11): «Publicar igual» aunque falten
   *  secretos en producción (el 428). Sólo la ruta del dueño lo pasa. */
  functions?: { skipMissingSecrets?: boolean };
  /** A Len Watch branch: the SOURCES (`data` with its pages, app and settings, the folder, the functions) are this
   *  worktree copy's; everything else (ownership, subdomain, backend, Stripe, releases, published hashes) the
   *  project's. The project's draft is never written. */
  sourcesFrom?: string;
  /** Explicit Control sources (e.g. `projectPublishedSources` when launching an A/B experiment or restoring Control A
   *  without pulling unpublished draft edits). */
  sourcesOverride?: { data: ProjectData; folder: Record<string, string> };
  /** Edge A/B testing (Plan 3): bake Control A + Variant B + `ab.json` atomically into the release. */
  abExperiment?: import("@/lib/publish/filesystem").AbPublishSpec;
  /** Extra release SHAs protected from `pruneOldReleases` (e.g. `controlReleaseSha`). */
  protectReleaseShas?: readonly string[];
  /** What to do when the project has a LIVE A/B experiment and this publish carries none (review item 13): a system
   *  republish passes `keep` (the split is re-emitted with the new control); the experiment's own decision, and the
   *  owner's «Stop and publish», pass `ending`; absent = refused (`AbExperimentRunningError`). Moot with the flag off. */
  abLive?: import("@/lib/ab/publish-guard").AbPublishPolicy;
}
interface PublishResult {
  subdomain: string;
  url: string;
  publishedAt: Date;
  sha?: string;
  /** With an A/B experiment: the asset paths Variant B overrides (the launch records them; every end purges them). */
  abOverrides?: readonly string[];
  /** Stripe (spec local 2026-10-21-stripe-integration, §6.4): what went to live mode and what the release carries live. */
  stripe?: { created: import("@/lib/stripe/twins/engine").TwinsPlanCounts; swaps: number; chargesEnabled: boolean | null };
}

/** The Edge Functions' sources inside an in-memory folder (the part of `/supabase/` the engine reads). */
function functionFilesOf(folder: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(folder).filter(([path]) => path.startsWith("/supabase/")));
}

export async function publishProject(
  params: PublishParams,
): Promise<PublishResult> {
  // 1. regex → length → reserved
  const v = validateSubdomain(params.subdomain);
  if (!v.ok) throw new SubdomainInvalidError(v.reason);
  // El `ref` del backend de un proyecto (lib/backend) vive en el mismo comodín
  // que las páginas: `<ref>.<publish host>`. Uno de 20 letras puede serlo.
  // (Import dinámico: el registro importa este fichero.)
  if (/^[a-z]{20}$/.test(v.value)) {
    const { isBackendRef } = await import("@/lib/backend/registry");
    if (await isBackendRef(v.value)) throw new SubdomainTakenError();
  }

  // 2. ownership — also pulls the current data.html so we can snapshot it.
  const projects = await db
    .select({
      id: schema.projects.id,
      userId: schema.projects.userId,
      title: schema.projects.title,
      data: schema.projects.data,
      subdomain: schema.projects.subdomain,
      logoUrl: schema.projects.logoUrl,
      // En el MISMO select que `data`: cápsula y documento tienen que venir
      // del mismo instante. Leerlos en dos consultas abre la ventana en la que
      // otra escritura cambia el HTML entre ambas y la cápsula pasa a
      // autorizar un documento que ya no es el que se va a publicar.
      // Y las de las subpáginas, en ese MISMO select y por el mismo motivo.
      // Olvidarla no daba error de tipos —`capsulaDePagina` acepta una fila sin
      // el campo— ni error en ejecución: cada subpágina se publicaba sin su
      // JavaScript, en silencio, y ni siquiera dejaba el log de omisión porque
      // ése también pregunta por la cápsula que no se había leído.
    })
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.id, params.projectId),
        eq(schema.projects.userId, params.userId),
      ),
    )
    .limit(1);
  const project = projects[0];
  if (!project) throw new ProjectNotFoundError();
  // A TOOL IS INSTALLED, NOT PUBLISHED (spec local 2026-11-04-herramientas-hechas-por-len, §4.2): refused here, at
  // the bottom door, before an address is claimed — whoever calls (the route, MCP, Len Watch).
  if ((project.data as { tool?: unknown } | null)?.tool) {
    const { ProjectIsToolError } = await import("@/lib/tools/errors");
    throw new ProjectIsToolError();
  }
  // A THEME IS INSTALLED, NOT PUBLISHED (spec local 2026-11-27-temas-del-workspace, §4.5): same bottom door, with themes
  // on or off — its /locale, /themes and preview page are never a website.
  if ((project.data as { theme?: unknown } | null)?.theme) {
    const { ProjectIsThemeError } = await import("@/lib/themes/errors");
    throw new ProjectIsThemeError();
  }
  // THE PERSON'S SPACE NEVER PUBLISHES (spec local 2026-11-19-agentes-para-todos, §6.2): same bottom door.
  if (isSpaceData(project.data as { space?: unknown } | null)) {
    const { ProjectIsSpaceError } = await import("@/lib/space/errors");
    throw new ProjectIsSpaceError();
  }
  // A LIVE A/B EXPERIMENT (review item 13): a release without its manifest would end the split in silence. Every caller
  // meets this door, so it is decided here — before an address is claimed or anything is written. A system republish
  // keeps the experiment (same Variant B, Control = the published sources); the experiment's own decision and the
  // owner's «Stop and publish» go through; anyone else is refused. With the flag off nothing is even looked up.
  let reemitted: import("@/lib/ab/live-publish").LiveAbPublish | null = null;
  if (abTestingEnabled()) {
    const { resolveAbPublish } = await import("@/lib/ab/publish-guard");
    reemitted = await resolveAbPublish({
      projectId: params.projectId,
      ownerId: params.userId,
      ...(params.abLive ? { policy: params.abLive } : {}),
      carriesExperiment: Boolean(params.abExperiment),
    });
    if (reemitted) {
      params = {
        ...params,
        sourcesOverride: reemitted.sourcesOverride,
        abExperiment: reemitted.abExperiment,
        protectReleaseShas: reemitted.protectReleaseShas,
      };
    }
  }
  // A PROMOTED WINNER NOT IN THE DRAFT YET (review): a publish FROM THE DRAFT — no sources of its own — would undo the promotion.
  // Asked here, at the bottom, so every door meets it (the web route, MCP, Len's card, the system sweeps).
  if (abTestingEnabled() && !params.sourcesOverride && !params.sourcesFrom && !params.abExperiment) {
    const { assertNoUnbroughtWinner } = await import("@/lib/ab/publish-guard");
    await assertNoUnbroughtWinner({ projectId: params.projectId, system: params.abLive === "keep" });
  }
  // LEN WATCH (spec local 2026-10-30-len-watch, §5.5): a branch's SOURCES are its worktree copy's. From here
  // `project.data` IS the copy's — the project's row is still the one owned, claimed and published, and its draft
  // is never written (see `persistLanguages` below).
  let branchFolder: Record<string, string> | null = null;
  if (params.sourcesOverride) {
    project.data = params.sourcesOverride.data;
    branchFolder = params.sourcesOverride.folder;
  } else if (params.sourcesFrom) {
    const { copySources } = await import("@/lib/len-watch/worktree");
    const src = await copySources(params.sourcesFrom);
    project.data = src.data;
    branchFolder = src.folder;
  }
  const dataMode = params.dataChanges?.mode ?? "system";
  // Functions and Stripe know an owner's publish or a system one; a branch is the owner's (its fix may change them).
  const ownerOrSystem: "owner" | "system" = dataMode === "system" ? "system" : "owner";

  // 3. tier limit — counts the user's OTHER active subdomains; updating
  // the same project (keeping its subdomain or renaming) doesn't count
  // toward the cap.
  const plan = await getUserPlan(params.userId);
  const cap = subdomainLimitForPlan(plan);
  const isClaimingNew = project.subdomain !== v.value;
  if (isClaimingNew && !params.bypassSubdomainLimit) {
    const others = await db
      .select({ count: sqlOp<number>`count(*)::int` })
      .from(schema.projects)
      .where(
        and(
          eq(schema.projects.userId, params.userId),
          isNotNull(schema.projects.subdomain),
          ne(schema.projects.id, params.projectId),
        ),
      );
    const count = others[0]?.count ?? 0;
    if (count >= cap) throw new SubdomainLimitError(cap);
  }

  // 3b. LAS EDGE FUNCTIONS (spec local 2026-10-11, Parte 2): compiladas para
  // producción y con sus secretos comprobados ANTES de reclamar nada — si no
  // compilan (422) o faltan secretos (428), no ha cambiado nada. Se despliegan
  // dentro de `beforeSwap`, tras las migraciones.
  const { prepareFunctionsForPublish } = await import("@/lib/functions/publish");
  // STRIPE (spec local 2026-10-21-stripe-integration, §6.4): the live ids already copied, read
  // without calling Stripe, so a system republish compares the right functions bundle.
  const stripeModule = await import("@/lib/stripe/publish");
  const { swapTwins } = await import("@/lib/stripe/twins/swap");
  const twinsSoFar = await stripeModule.storedTwins(params.projectId);
  const funciones = await prepareFunctionsForPublish(params.projectId, {
    mode: ownerOrSystem,
    skipMissingSecrets: params.functions?.skipMissingSecrets === true,
    ...(twinsSoFar.size > 0 ? { swap: (t: string) => swapTwins(t, twinsSoFar) } : {}),
    ...(params.sourcesFrom ? { sourcesFrom: params.sourcesFrom } : {}),
    // Explicit sources (an A/B launch or re-emit, a control restore) carry THEIR functions: the draft's must not go to
    // production under a page that doesn't match them (review item 18).
    ...(params.sourcesOverride ? { files: functionFilesOf(params.sourcesOverride.folder) } : {}),
  });

  // Born-complete the <head> at publish too, so even legacy projects (and
  // pages published without ever opening the editor) ship with a real meta
  // description / og tags / favicon. Then resolve a RASTER og:image (the page's
  // hero, or a rendered branded card) so the link unfurls on WhatsApp / X /
  // Facebook — and fill twitter:image / og:image dims / og:url. Both soft: a
  // hiccup must never block a publish.
  let html = ensurePageMeta(project.data?.html ?? "", pageMetaFor({ provenance: "authored", title: project.title }));
  try {
    const baseUrl = `https://${v.value}.${publishBaseHost()}`;
    html = await ensureSocialOgImage(html, { title: project.title, baseUrl });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[publish] social og:image failed; continuing", err);
  }
  const now = new Date();

  // Speak Every Language: which locales to publish alongside the root doc.
  // An explicit param wins (and is persisted below); otherwise the stored
  // project setting drives the republish.
  const settings = project.data?.settings ?? {};
  const sourceLang = detectHtmlLang(html) ?? "en";
  const targets = (params.languages ?? settings.languages ?? []).filter(
    (code) => isPublishLocale(code) && code !== sourceLang,
  );
  const persistLanguages = params.languages !== undefined;

  // LOS AJUSTES QUE SE ESCRIBEN, que son los que tiene que medir la huella.
  // La huella se calculaba con `project.data?.settings` —los de ANTES— y la
  // MISMA escritura guardaba `settings.languages` unas líneas más abajo, así
  // que toda publicación que persistiera idiomas dejaba la marca de «cambios
  // sin publicar» encendida sobre una página recién publicada. Y la persiste
  // SIEMPRE la primera vez: el modal manda `languages` aunque venga vacío.
  // MEDIDO el 2026-09-16 en el dev —la franja de la Bandeja volvía a decir
  // «contestará la IA cuando publiques» justo después de publicar—, y la
  // segunda publicación la apagaba porque ya no cambiaba nada.
  const ajustesPublicados = persistLanguages
    ? { ...settings, languages: targets }
    : settings;

  // 4. DB upsert — claim the subdomain. We do this BEFORE the filesystem
  // write so a UNIQUE collision short-circuits without leaving an orphan
  // directory. On FS failure below we roll back.
  // ⚰️ Aquí se extraían los almacenes que la página declaraba (`data-ol-stores`)
  // y se horneaban los de «lectura» en el HTML. Se retiraron el 2026-10-04: los
  // datos de una página van a su backend de Supabase.

  // LA CARPETA (pieza 9 de Len 2.5): se publica lo que hay AHORA, y su huella
  // queda como la publicada para que «cambios sin publicar» se apague. Leída
  // una vez: lo que se escribe al disco y lo que se apunta son lo mismo.
  // UNA APP WEB: sus variables de PRODUCCIÓN (spec local 2026-10-10), leídas
  // UNA vez: las que van dentro del paquete y la huella que apaga «cambios sin
  // publicar» son las mismas.
  const app = project.data?.app ?? null;
  const build = project.data?.build ?? null;
  const ownProductionEnv = app ? await envVarsFor(params.projectId, "production") : {};
  const projectFiles = branchFolder ?? (await listProjectFiles(params.projectId));

  // STRIPE (spec local 2026-10-21-stripe-integration, §6.4): before claiming anything, what would go
  // to live mode; no live key → the functions' 428, keys of two accounts → 422.
  const stripe = await stripeModule.prepareStripeForPublish(params.projectId, {
    mode: ownerOrSystem,
    skipMissingSecrets: params.functions?.skipMissingSecrets === true,
    // Variant B is published too, and it can use a price, a product or a payment link that control doesn't: its documents
    // are read for Stripe references like control's, or what only B uses would ship in test mode (G1+G3 review).
    texts: [
      html,
      ...splitPagesForPublish(project.data).publicPages.map((p) => p.html),
      ...Object.values(projectFiles),
      ...(params.abExperiment
        ? [
            params.abExperiment.variantB.html,
            ...(params.abExperiment.variantB.pages ?? []).map((p) => p.html),
            ...(params.abExperiment.variantB.files ?? []).map((f) => f.content),
          ]
        : []),
    ],
    liveFunctions: funciones?.functions ?? [],
  });

  const previousSubdomain = project.subdomain;
  const previousPublished = await db
    .select({
      publishedAt: schema.projects.publishedAt,
      publishedHtml: schema.projects.publishedHtml,
      publishedHomeHash: schema.projects.publishedHomeHash,
      publishedPagesHash: schema.projects.publishedPagesHash,
      publishedFilesHash: schema.projects.publishedFilesHash,
      publishedEnvHash: schema.projects.publishedEnvHash,
      publishedReleaseSha: schema.projects.publishedReleaseSha,
      status: schema.projects.status,
    })
    .from(schema.projects)
    .where(eq(schema.projects.id, params.projectId))
    .limit(1);
  const prev = previousPublished[0];

  try {
    await db
      .update(schema.projects)
      .set({
        subdomain: v.value,
        publishedAt: now,
        publishedHtml: html,
        publishedHomeHash: hashHomeDoc(project.data?.html ?? "", ajustesPublicados),
        publishedPagesHash: hashSitePages(project.data),
        publishedFilesHash: folderFingerprint(projectFiles),
        publishedEnvHash: envHashOf(ownProductionEnv),
        status: "published",
        deployUrl: `${v.value}.${publishBaseHost()}`,
        updatedAt: now,
        // `data` sólo cuando cambian los idiomas. (Desde el 2026-08-29 se
        // escribía en cada publicación para guardar los almacenes declarados;
        // se retiraron el 2026-10-04.)
        // 🔴 Never for a Len Watch branch: `project.data` is the copy's, and this would write it over the draft.
        // Nor for explicit sources (`sourcesOverride`): they are the PUBLISHED version, and this would write it over the draft.
        ...(project.data && persistLanguages && !params.sourcesFrom && !params.sourcesOverride
          ? { data: { ...project.data, settings: ajustesPublicados } }
          : {}),
      })
      .where(eq(schema.projects.id, params.projectId));
  } catch (err) {
    if (isUniqueViolation(err)) throw new SubdomainTakenError();
    throw err;
  }

  // 5. Filesystem write. On failure, undo the DB row so the user can
  // try again (or pick a different subdomain) without the row claiming
  // a sub they didn't actually publish.
  //
  // Failure modes we recover from here:
  //   - publishToDir creates `<sub>/releases/` via mkdir BEFORE the
  //     HTML pipeline runs (Tailwind bake, asset migration). If any of
  //     those throw, we end up with an empty `<sub>/` dir on disk +
  //     potentially the subdomain claimed in DB. Both are leaks.
  //   - The Caddy wildcard would serve a stale `current/` symlink (from
  //     a prior publish of the same sub) even after our DB rollback,
  //     so the dir cleanup must run as well.
  // Resolve effective logo URL: explicit DB value wins, else auto-extract
  // from the HTML at publish time. Failures soft-fail to no logo injection.
  let effectiveLogoUrl: string | null = project.logoUrl;
  try {
    effectiveLogoUrl = await resolveProjectLogo({
      projectId: params.projectId,
      userId: params.userId,
      currentLogoUrl: project.logoUrl,
      html,
      isApp: app !== null || build !== null,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[publish] logo resolution failed; publishing without it", err);
    effectiveLogoUrl = project.logoUrl;
  }

  // Con Miembros retirado (2026-08-21) no hay páginas restringidas: todas son
  // públicas. `splitPagesForPublish` sobrevive porque lo usa `lib/integrations`,
  // y ya devuelve `gatedPages` vacío sin el módulo.
  const { publicPages } = splitPagesForPublish(project.data);

  // ⚰️ Aquí se leían los items del catálogo para hornearlos. Se fue con el
  // horneado el 2026-08-29 (un catálogo pasó a ser un almacén de `lectura`, y
  // los almacenes se retiraron a su vez el 2026-10-04).
  // ⚰️ Aquí se leía `settings.liveData`, la hoja de datos vivos, para
  // hornearla. Se retiró con la función en Len 2.1 (2026-09-30).

  // ⚰️ Aquí se buscaba el perfil del negocio para hornear la banda «Mis
  // plataformas». Se va con ella el 2026-08-29: era su único consumidor, así
  // que publicar deja de pagar una consulta por una sección que ya no existe.
  // UNA APP WEB (spec local 2026-10-07-apps): su carpeta se compila al
  // publicar (`publishToDir`) con su `import.meta.env` público. Sin traducción
  // automática: su texto vive en el código, no en el documento (H15).
  const entornoDeLaApp = app ? await entornoPublicoDeLaApp(params.projectId, "production", ownProductionEnv, { sub: v.value }) : undefined;
  let publishResult: {
    sha: string;
    html: string;
    written: boolean;
    locales: string[];
    abOverrides?: readonly string[];
  };
  // THE PERSON'S OWN ASSISTANT (spec local 2026-11-06-asistente-propio, §4.4.5): on the page → her bubble, and what
  // she knows is what this publish writes (below, after it succeeds).
  const ella = assistantsEnabled()
    ? await assistantOnPage(params.projectId).catch((err: unknown) => {
        console.warn("[publish] couldn't tell whether the page's own assistant is on", err);
        return null;
      })
    : null;
  try {
    // STRIPE (spec local 2026-10-21-stripe-integration, §6.4): copy to live mode now —the release is
    // content-addressed, so the live ids must exist before it is written— and write it with them.
    // The sources and the published hashes keep the test ids: the canvas stays in test mode.
    const twins = stripe ? await stripe.apply() : null;
    const toLive = twins && twins.size > 0 ? (t: string) => swapTwins(t, twins) : null;
    publishResult = await publishToDir({
      subdomain: v.value,
      html: toLive ? toLive(html) : html,
      projectId: params.projectId,
      formConfigs: project.data?.settings?.forms,
      analyticsEnabled: !project.data?.settings?.analyticsDisabled,
      logoUrl: effectiveLogoUrl,
      // The page's bubble: the person's own assistant when she is on it (phase 2A), today's assistant otherwise.
      assistant: assistantBakeOf({
        legacyEnabled: Boolean(project.data?.settings?.assistant?.enabled),
        businessName: project.title || v.value,
        onPage: ella ? { name: ella.assistant.name, color: ella.assistant.color, look: ella.assistant.look } : null,
      }),
      chat: project.data?.settings?.chat?.enabled
        ? {
            enabled: true,
            mount: project.data.settings.chat.mount ?? "both",
            selfServeJoin: project.data.settings.chat.selfServeJoin !== false,
            title: project.title,
            identityMode: project.data?.settings?.chat?.identityMode,
            welcome: project.data?.settings?.chat?.welcome,
            quickReplies: project.data?.settings?.chat?.quickReplies,
            theme: project.data?.settings?.chat?.theme,
          }
        : undefined,
      pages: toLive ? publicPages.map((p) => ({ ...p, html: toLive(p.html) })) : publicPages,
      files: Object.entries(projectFiles).map(([path, content]) => ({ path, content: toLive ? toLive(content) : content })),
      app,
      ...(build ? { build } : {}),
      ...(entornoDeLaApp ? { entorno: entornoDeLaApp } : {}),
      // LOS DATOS (spec local 2026-10-09): con la release ya escrita y antes de
      // activarla, las migraciones del borrador a producción. Y DESPUÉS, las
      // Edge Functions de producción (spec local 2026-10-11). Si algo falla o
      // pide confirmación, la release no se activa y el catch de abajo deshace la fila.
      beforeSwap: async () => {
        const { backendConfigured } = await import("@/lib/backend/pg");
        // A Len Watch branch carries no data changes (§5.5): the draft's migrations are the owner's, half done.
        if (dataMode !== "skip" && backendConfigured()) {
          const { publishDataChanges } = await import("@/lib/backend/data-changes");
          await publishDataChanges({ projectId: params.projectId, ...params.dataChanges, mode: dataMode });
        }
        await funciones?.deploy(toLive ?? undefined);
      },
      sourceLang,
      // `targets` ya viene filtrado (códigos válidos, sin el idioma de origen),
      // así que es exactamente «lo que debería salir». Comparar contra ESTO es
      // lo que permite decirle al dueño qué idioma se cayó.
      localesPedidos: app || build ? [] : targets,
      // Variant B takes the same pre-bake steps as control above: the head pass and Stripe's live ids (review item 16).
      ...(params.abExperiment
        ? { abExperiment: await prebakeVariantB(params.abExperiment, { title: project.title, baseUrl: `https://${v.value}.${publishBaseHost()}`, toLive }) }
        : {}),
      ...(params.protectReleaseShas?.length ? { protectReleaseShas: params.protectReleaseShas } : {}),
      buildLocaleDocs:
        !app && !build && targets.length > 0
          ? (finalHtml) =>
              localizeForPublish({
                projectId: params.projectId,
                ownerId: params.userId,
                html: finalHtml,
                targets,
                sourceLang,
              })
          : undefined,
    });
  } catch (err) {
    // Roll back DB. We loudly log rollback failures instead of silently
    // swallowing — silent rollback failures are exactly how production
    // ends up with phantom subdomains (DB claims live, disk has nothing).
    //
    // 🔴 `data` NO SE RESTAURA, Y ES DELIBERADO. El UPDATE de ida sí lo
    // escribe (los idiomas, los ajustes), y esa
    // escritura SOBREVIVE a la vuelta atrás. `prev` ni lo selecciona.
    //
    // Lo que eso deja es CORRECTO, no un fallo: el disco sigue sirviendo la
    // release anterior y el borrador ya no es igual, así que «cambios sin
    // publicar» dice la verdad. Lo que no se ve es la causa — esa marca la
    // encendió nuestro fallo de disco, no el dueño, y sólo se apaga
    // publicando otra vez. Deuda de CLARIDAD, asumida a propósito.
    //
    // Y no se arregla restaurándolo: `data` se escribe con compare-and-swap
    // (`actualizarData`) precisamente porque una publicación dura segundos y
    // en ese hueco cabe una edición del dueño o una vuelta de Len. Un
    // `data: prev.data` a pelo aquí la pisaría sin que nada fallara —
    // cambiaría una molestia por una pérdida de datos. Si algún día se
    // quiere, la forma es la misma que usa el resto del repo: leer, fusionar
    // y escribir sólo si la fila no se ha movido.
    try {
      await db
        .update(schema.projects)
        .set({
          subdomain: previousSubdomain,
          publishedAt: prev?.publishedAt ?? null,
          publishedHtml: prev?.publishedHtml ?? null,
          // La huella de la CASA también, no sólo la de las páginas. Sin
          // esta línea la vuelta atrás dejaba la huella de la release que no
          // llegó al disco: la franja y Len dirían «ya está publicado» sobre
          // una edición que el visitante no ve, porque el disco sigue
          // sirviendo la anterior. El fallo seguro es sobre-reportar.
          publishedHomeHash: prev?.publishedHomeHash ?? null,
          publishedPagesHash: prev?.publishedPagesHash ?? null,
          publishedFilesHash: prev?.publishedFilesHash ?? null,
          publishedEnvHash: prev?.publishedEnvHash ?? null,
          publishedReleaseSha: prev?.publishedReleaseSha ?? null,
          status: prev?.status ?? "draft",
          deployUrl: previousSubdomain
            ? `${previousSubdomain}.${publishBaseHost()}`
            : null,
          updatedAt: now,
        })
        .where(eq(schema.projects.id, params.projectId));
    } catch (rollbackErr) {
      // eslint-disable-next-line no-console
      console.error(
        "[publish] CRITICAL: rollback failed for project",
        params.projectId,
        "subdomain may be stuck at",
        v.value,
        rollbackErr,
      );
    }
    // Clean up the orphan dir we just created on disk (if any).
    // Only do this when CLAIMING NEW — never blow away a previously-
    // published sub's dir on a rename-failure case.
    if (isClaimingNew) {
      try {
        await unpublishDir(v.value);
      } catch (cleanupErr) {
        // eslint-disable-next-line no-console
        console.warn(
          "[publish] could not clean up orphan dir after failure",
          v.value,
          cleanupErr,
        );
      }
    }
    throw err;
  }

  // 5b. Persist the release sha so the rollback UI knows which entry is
  // currently live. The first UPDATE above happens before publishToDir
  // because we need to claim the subdomain in DB before writing the
  // filesystem; this second UPDATE happens after publishToDir succeeds.
  // LA INTERACTIVIDAD YA NO SE PUEDE PERDER AQUÍ.
  //
  // Este bloque avisaba al usuario cuando su página se publicaba sin el
  // JavaScript que sí tenía: la cápsula no cuadraba con el documento y el
  // publicador la omitía. Era un aviso honesto sobre un fallo que sólo existía
  // porque el script vivía FUERA del documento y había que volver a atarlo.
  //
  // Ahora el `<script>` es parte de `data.html`, así que se publica por la
  // misma razón por la que se publica el `<h1>` — y por la misma razón no se
  // puede quedar por el camino. No hay nada que avisar.
  await db
    .update(schema.projects)
    .set({
      publishedReleaseSha: publishResult.sha,
      updatedAt: now,
    })
    .where(eq(schema.projects.id, params.projectId))
    .catch((err) => {
      // The release is live on disk; missing the SHA in DB just means the
      // "Previous deploys" UI won't highlight which is current. Soft-fail.
      // eslint-disable-next-line no-console
      console.error("[publish] failed to persist publishedReleaseSha", err);
    });

  // 5a'. A system republish that kept a live experiment alive: the experiment's release is this one now, and the overrides it
  // added are purged like the launch's (never throws: the release is live).
  if (reemitted) {
    const { recordAndPurgeReemit } = await import("@/lib/ab/reemit");
    await recordAndPurgeReemit(reemitted.experiment, v.value, publishResult, publishResult.locales, params.userId);
  }

  // 5b'. LEN WATCH + EDGE A/B TESTING: what just went live, kept as a commit off the
  // branches so a fix or A/B Variant B can be cut from it. Skipped when publishing an active
  // A/B experiment (so Control A stays the clean published baseline).
  if (
    project.data &&
    !params.abExperiment &&
    ((await import("@/lib/len-watch/enabled")).lenWatchEnabled() ||
      (await import("@/lib/ab/enabled")).abTestingEnabled())
  ) {
    const { recordPublishedSources } = await import("@/lib/len-watch/published-sources");
    void recordPublishedSources({ projectId: params.projectId, ownerId: params.userId, data: project.data, folder: projectFiles });
  }

  // 5b'. THE PERSON'S OWN ASSISTANT: what she knows of a project she serves is what it just published, never the draft
  // (phase 2A) — whether or not her bubble is on it (phase 4: she talks about each of her person's projects). With her on
  // the page, this publish baked her bubble.
  const suya = ella ?? (assistantsEnabled() ? await assistantOfProject(params.projectId).catch(() => null) : null);
  const learnedAt = new Date();
  if (suya && project.data && !params.abExperiment) {
    await rememberWhatWasPublished(params.projectId, project.data, learnedAt, { save: saveKnowledge, switchOldOff: switchOldAssistantOff, publicData: publicDataOf }, { onPage: Boolean(ella) });
  }

  // 5c. Fire-and-forget R2 backup of the release HTML. The nightly rclone
  // sync is the durability backstop; this gives us a lower-RPO copy that
  // lands in cloud storage seconds after the publish. Soft-fails if R2
  // env vars are unset or the upload errors — neither blocks the publish.
  if (publishResult.written) {
    void backupReleaseToR2(v.value, publishResult.sha, publishResult.html);
  }

  // 6. If the project's subdomain changed (rename), clean up the old dir AND
  // purge the old subdomain at the edge (home + every subpage) — else CF keeps
  // serving the project at its previous address after a rename.
  if (previousSubdomain && previousSubdomain !== v.value) {
    await unpublishDir(previousSubdomain).catch(() => {});
    await purgeSubdomain(previousSubdomain, pageEdgePaths(project.data)).catch(() => {});
  }

  // 7. Snapshot the published HTML into the version history so the user
  // has a permanent "this is what's live right now" marker — one snapshot
  // per document (home + each site page, in its own scope). createVersion
  // dedups within the scope, so pages unchanged since their last snapshot
  // cost nothing. Soft-fail — the publish itself is already done.
  const publishLabel = `Published to ${v.value}.${publishBaseHost()}`;
  await createVersion({
    projectId: params.projectId,
    html,
    label: publishLabel,
    source: "publish",
  }).catch((err) => {
    // eslint-disable-next-line no-console
    console.error("[publish] version snapshot failed", err);
  });
  for (const pg of pagesForPublish(project.data)) {
    await createVersion({
      projectId: params.projectId,
      html: pg.html,
      label: publishLabel,
      source: "publish",
      page: pg.slug,
    }).catch((err) => {
      // eslint-disable-next-line no-console
      console.error("[publish] page version snapshot failed", pg.slug, err);
    });
  }

  // 8. Purge the Cloudflare edge cache so the next visitor sees the
  // new HTML instead of the previous deploy. Soft-fails when CF env
  // vars aren't set or the API call errors — stale edge content will
  // flush within `s-maxage` anyway. Locale variants, site pages (CF
  // caches /pricing and /pricing/ as distinct URLs — purge both) and
  // the sitemap purge too.
  await purgeSubdomain(v.value, [
    ...publishResult.locales.map((l) => `/${l}/`),
    ...pageEdgePaths(project.data),
    "/sitemap.xml",
  ]);

  // 8b. THE PERSON'S OWN ASSISTANT in an app: its document is a shell, so what she knows is what its screens say, read
  // from the public address once the edge is clean. Not on bulk republishes, which change no words.
  if (suya && project.data?.app && !params.abExperiment && !params.skipFlightCheck) {
    void (async () => {
      const [{ learnAppScreens }, { reachablePublishedOrigin }] = await Promise.all([import("@/lib/assistants/visitor/app-screens"), import("@/lib/len-watch/owner")]);
      const url = reachablePublishedOrigin(v.value);
      if (url) await learnAppScreens({ url, save: (screens) => saveScreens(params.projectId, knowledgeOfScreens(screens, learnedAt), learnedAt) });
    })().catch((err: unknown) => console.warn("[publish] the app's screens weren't read for its assistant", err));
  }

  // 9. Refresh the card thumbnail from the just-published bytes. Fire-and-
  // forget + soft-fail (same posture as the R2 backup above) — the publish is
  // already done; a stale or missing thumbnail must never block it. From the
  // RELEASE served like Caddy (14/10): an app's shell alone painted nothing.
  void renderProjectThumbnail({ projectId: params.projectId, html, release: { subdomain: v.value, sha: publishResult.sha } });

  // 10. Flight Check: Lighthouse the release artifact and persist the lab
  // report (the publish modal's Speed Card polls it). Fire-and-forget,
  // serialized to one Chrome at a time, idempotent per (project, sha). Skipped
  // on bulk republishes so a catalog-wide sweep doesn't queue N Chrome audits.
  if (!params.skipFlightCheck) {
    void runFlightCheck({
      projectId: params.projectId,
      subdomain: v.value,
      releaseSha: publishResult.sha,
    });
  }

  // 11. Project email (spec local 2026-10-22-email-integration, 6.1): publishing checks the
  // project's email domain again, without waiting — the owner who just set the DNS
  // doesn't wait for the timer.
  void checkEmailDomainAfterPublish(params.projectId);

  return {
    subdomain: v.value,
    url: `https://${v.value}.${publishBaseHost()}`,
    publishedAt: now,
    sha: publishResult.sha,
    ...(publishResult.abOverrides ? { abOverrides: publishResult.abOverrides } : {}),
    ...(stripe
      ? { stripe: { created: { ...stripe.preview.plan.create }, swaps: stripe.preview.plan.swaps, chargesEnabled: stripe.preview.plan.chargesEnabled } }
      : {}),
  };
}

/** Publish step 11. Never throws: the publish is already done. */
async function checkEmailDomainAfterPublish(projectId: string): Promise<void> {
  try {
    const { emailEnabledIn } = await import("@/lib/project-email/enabled");
    if (!emailEnabledIn()) return;
    const [{ realDomainDeps }, { checkDomain }] = await Promise.all([import("@/lib/project-email/real"), import("@/lib/project-email/domain")]);
    const deps = realDomainDeps();
    const row = await deps.store.getDomain(projectId);
    if (!row || row.status === "failed") return;
    await checkDomain(projectId, deps);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[publish] email domain check failed", projectId, err);
  }
}

interface UnpublishParams {
  projectId: string;
  userId: string;
}

export async function unpublishProject(params: UnpublishParams): Promise<void> {
  const rows = await db
    .select({
      id: schema.projects.id,
      subdomain: schema.projects.subdomain,
      status: schema.projects.status,
      data: schema.projects.data,
    })
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.id, params.projectId),
        eq(schema.projects.userId, params.userId),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new ProjectNotFoundError();
  // Safe to call even when not published — just a no-op.
  if (!row.subdomain) return;
  // Taking the site down would end a live A/B experiment (review item 13): decide the test first.
  if (abTestingEnabled()) await (await import("@/lib/ab/publish-guard")).assertNoLiveExperiment(params.projectId);

  const sub = row.subdomain;
  const subpagePaths = pageEdgePaths(row.data);
  await db
    .update(schema.projects)
    .set({
      subdomain: null,
      publishedAt: null,
      publishedHtml: null,
      publishedPagesHash: null,
      publishedFilesHash: null,
      publishedEnvHash: null,
      publishedReleaseSha: null,
      // Flip published → draft. Archived stays archived (deliberate
      // un-publish of an archived project is rare but should preserve
      // its archived state).
      status: row.status === "published" ? "draft" : row.status,
      deployUrl: null,
      updatedAt: new Date(),
    })
    .where(eq(schema.projects.id, params.projectId));

  // The person's own assistant forgets what it published (final review I1): never told to other pages' visitors or to
  // her owner as live. Fail-soft: unpublishing goes on.
  await forgetWhatWasPublished(params.projectId).catch((err: unknown) => console.warn("[assistants] what an unpublished project published wasn't forgotten", err));

  // Filesystem cleanup is best-effort. The subdomain is already freed by
  // the DB update above; a stranded dir is harmless because nginx will
  // 404 once nobody re-claims it.
  await unpublishDir(sub).catch(() => {});

  // Purge the edge cache so visitors get a 404 immediately instead of
  // a stale HIT for up to `s-maxage` — home AND every subpage (else a
  // taken-down subpage keeps serving its old content at the edge).
  await purgeSubdomain(sub, subpagePaths);
}

// ─────────────────────────────────────────────────────────────────────────────
// Rollback — flip the live `current` symlink to a prior release.
//
// Does NOT regenerate HTML or run the orchestrator. The release dir already
// holds the optimized HTML from when it was first published; we just point
// the symlink at it and purge CF. publishedHtml + publishedReleaseSha are
// re-synced to the rolled-back content so the UI's drift detection stays
// accurate.
// ─────────────────────────────────────────────────────────────────────────────

export class ReleaseUnavailableError extends Error {
  constructor() {
    super("release unavailable");
    this.name = "ReleaseUnavailableError";
  }
}

interface RollbackParams {
  projectId: string;
  userId: string;
  sha: string;
}
interface RollbackResult {
  sha: string;
  url: string;
  publishedAt: Date;
}

export async function rollbackProject(
  params: RollbackParams,
): Promise<RollbackResult> {
  const rows = await db
    .select({
      id: schema.projects.id,
      subdomain: schema.projects.subdomain,
      data: schema.projects.data,
    })
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.id, params.projectId),
        eq(schema.projects.userId, params.userId),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new ProjectNotFoundError();
  if (!row.subdomain) throw new ReleaseUnavailableError();
  // Going back to an older release ends a live A/B experiment too (review item 13).
  if (abTestingEnabled()) await (await import("@/lib/ab/publish-guard")).assertNoLiveExperiment(params.projectId);

  let html: string;
  try {
    html = await readRelease(row.subdomain, params.sha);
  } catch (err) {
    if (err instanceof ReleaseNotFoundError) throw new ReleaseUnavailableError();
    throw err;
  }

  try {
    await rollbackToSha(row.subdomain, params.sha);
  } catch (err) {
    if (err instanceof ReleaseNotFoundError) throw new ReleaseUnavailableError();
    throw err;
  }

  const now = new Date();
  await db
    .update(schema.projects)
    .set({
      publishedAt: now,
      publishedHtml: html,
      // The rolled-back release's SOURCE isn't recorded anywhere (we only read
      // the optimized bytes back off disk), so both fingerprints go NULL and
      // the pill falls back to the legacy comparison until the next real
      // publish records fresh ones.
      publishedHomeHash: null,
      publishedPagesHash: null,
      // La carpeta de una release vieja no se conoce: nula, y si hoy hay
      // carpeta la píldora se enciende (sobre-reportar es el fallo seguro).
      publishedFilesHash: null,
      // Las variables con que se publicó aquella release no se conocen: nula,
      // y si hoy hay variables de producción la píldora se enciende.
      publishedEnvHash: null,
      publishedReleaseSha: params.sha,
      updatedAt: now,
    })
    .where(eq(schema.projects.id, params.projectId));

  await createVersion({
    projectId: params.projectId,
    html,
    label: `Rolled back to ${params.sha}`,
    source: "publish",
  }).catch((err) => {
    // eslint-disable-next-line no-console
    console.error("[rollback] version snapshot failed", err);
  });

  // Purge home AND every subpage — else a rollback leaves subpages serving the
  // pre-rollback (wrong) content while only home flips, an inconsistent site.
  await purgeSubdomain(row.subdomain, pageEdgePaths(row.data));

  return {
    sha: params.sha,
    url: `https://${row.subdomain}.${publishBaseHost()}`,
    publishedAt: now,
  };
}

export async function getSubdomainOwner(
  subdomain: string,
): Promise<{ userId: string; projectId: string } | null> {
  const v = validateSubdomain(subdomain);
  if (!v.ok) return null;
  const rows = await db
    .select({
      userId: schema.projects.userId,
      projectId: schema.projects.id,
    })
    .from(schema.projects)
    .where(eq(schema.projects.subdomain, v.value))
    .limit(1);
  const row = rows[0];
  return row ? { userId: row.userId, projectId: row.projectId } : null;
}

export async function countUserSubdomains(userId: string): Promise<number> {
  const rows = await db
    .select({ count: sqlOp<number>`count(*)::int` })
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.userId, userId),
        isNotNull(schema.projects.subdomain),
      ),
    );
  return rows[0]?.count ?? 0;
}

/** Count of projects created within the last `days` days. Powers the
 *  "pages generated this week" stat on the marketing hero. */
/** Pages currently live — projects holding a claimed subdomain (their custom
 *  domains ride on the same claim, so this covers both). */
export async function countLiveProjects(): Promise<number> {
  const rows = await db
    .select({ count: sqlOp<number>`count(*)::int` })
    .from(schema.projects)
    .where(isNotNull(schema.projects.subdomain));
  return rows[0]?.count ?? 0;
}

export async function countProjectsSince(days: number): Promise<number> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ count: sqlOp<number>`count(*)::int` })
    .from(schema.projects)
    .where(gte(schema.projects.createdAt, since));
  return rows[0]?.count ?? 0;
}

// Postgres UNIQUE-violation SQLSTATE. node-postgres surfaces it cleanly on
// err.code; keep the err.cause.code + message checks as defensive fallbacks.
function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { code?: unknown; cause?: { code?: unknown } };
  if (anyErr.code === "23505") return true;
  if (anyErr.cause && (anyErr.cause as { code?: unknown }).code === "23505") {
    return true;
  }
  // Last-resort: some drivers pack the code into the message string.
  const msg = err instanceof Error ? err.message : "";
  return /23505/.test(msg);
}
