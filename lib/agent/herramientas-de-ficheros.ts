/**
 * LEN 2.0 — Read, Edit, Write, Grep y Glob contra el proyecto de verdad
 * (plans/len-2/ficheros-plan.md).
 *
 * Las piezas puras viven en `lib/agent/ficheros/`: el contrato de Claude Code,
 * mensaje a mensaje. Esto es lo único que sabe de OpenLen: de dónde salen los
 * ficheros (`data.html`, `data.pages`) y por dónde se guardan — el MISMO camino
 * que el resto de escrituras (`preparePage` → `persistPage`), con sus
 * invariantes: `data-slot-path` se rechaza, se archiva el «antes» para
 * deshacer, y un guardado que choca no pisa lo del dueño.
 */

// Efecto en la caché: lo que devuelven Read, Edit, Write, Grep y Glob (y el aviso de visitantes) se guarda tal cual en la transcripción; nada de aquí reescribe un mensaje anterior.
import "server-only";

import type { AgentDeps, AgentSession, ToolOutcome } from "@/lib/agent/tools";
import { ATTACHMENTS_DIR, readAttachment } from "@/lib/agent/attachments";
import { createConcurrencyLimit } from "@/lib/agent/concurrency-limit";
import { MAX_CONCURRENT_VISITS } from "@/lib/agent/tools";
import { personOf } from "@/lib/agent/person";
import { detectSlotPath } from "@/lib/html-engine";
import { diagnosticosDeLaEscritura } from "@/lib/agent/diagnosticos-de-la-escritura";
import { persistPage } from "@/lib/page-engine/persist";
import { preparePage } from "@/lib/page-engine/prepare";
import { MAX_SITE_PAGES, validatePageSlug, withoutPage } from "@/lib/projects/site-pages";
import type { ProjectData } from "@/lib/projects/types";
import { diagnosticosDeLaApp, erroresDeLaApp, problemasDelCascaron, shellEntry } from "@/lib/agent/compila-la-app";
import { decideAppShapeTransition, decideBuildShapeTransition } from "@/lib/agent/sync-app-shape";
import { CATALOGO_ACTUAL } from "@/lib/apps/dependencias";
import { textoDeDiagnostico } from "@/lib/apps/compilador";
import { multiLangEnabled } from "@/lib/projects/multi-lang-enabled";
import { unifiedProjectEnabled } from "@/lib/projects/unified-enabled";
import { isFunctionsInputPath } from "@/lib/functions/project-files";
import { typesAndLintAfterWrite } from "@/lib/agent/types-and-lint";
import type { Diagnostico } from "@/lib/agent/diagnosticos";
import { ejecutarRead, noExiste, normalizarFinales, type Leidos } from "@/lib/agent/ficheros/read";
import { collectPathRules } from "@/lib/agent/ficheros/path-rules";
import { coercerEntradaEdit, planearEdit, type PlanDeEdit } from "@/lib/agent/ficheros/edit";
import { coercerEntradaMultiEdit, planearMultiEdit } from "@/lib/agent/ficheros/multi-edit";
import { coercerEntradaWrite, planearWrite } from "@/lib/agent/ficheros/write";
import { addedOnSaveNote } from "@/lib/agent/ficheros/added-on-save";
import { ejecutarGrep, type EntradaGrep, type SitioBuscable } from "@/lib/agent/ficheros/grep";
import { ejecutarGlob } from "@/lib/agent/ficheros/glob";
import {
  ficherosDelSitio,
  leerFichero,
  paginaDeRuta,
  resolverRuta,
  rutaDePagina,
  rutaRelativa,
  sinOpIds,
} from "@/lib/agent/ficheros/sitio";
import { CLAVE_TOOL_RESULT, exito, fallo, formatoDeBytes, type Resultado } from "@/lib/agent/ficheros/resultado";
import { IMAGE_FILE, MAX_IMAGE_READ_BYTES, imageEmpty, imageTooLarge, imageTypeOf, notAnImage } from "@/lib/agent/image-bytes";
import { READ_BACK_NOTE, VIDEO_FILE, parseImageRegion, readImageNote, regionOnlyForImages, videoReadError, type ImageRegion } from "@/lib/agent/image-region";
import { terminalEncendida } from "@/lib/agent/terminal/declaracion";
import { ASSISTANT_CUSTOMERS, ASSISTANT_MEMORY, HOME_DIR, MEMORY_INDEX, PERSONAL_LEN_MD, PROJECT_LEN_MD, isLegacyMemoryPath, memoryLayerOf, noteNameOf, notePath } from "@/lib/agent/ficheros/len-md";
import { mountedSite } from "@/lib/agent/ficheros/mounted";
import { ASSISTANT_PROJECTS_PATH } from "@/lib/assistants/projects-text";
import { SERVED_FOLDERS, servedFolderAt, servedFolderOf } from "@/lib/assistants/served-folders";
import { MAX_NOTES_PER_PROJECT, MEMORY_INDEX_MAX, buildMemoryIndex, parseNote, serializeNote } from "@/lib/agent/memory/note";
import { SITE_FILE_REFUSAL, deletionRefusal } from "@/lib/agent/terminal/deletion-rule";
import { findSecret } from "@/lib/agent/memory/secrets";
import { ONLY_SKILL_MD, isUnderSkillsDir, skillPath, skillPathOf } from "@/lib/agent/skills/paths";
import { MAX_SKILLS_PER_SCOPE, parseSkillFile } from "@/lib/agent/skills/skill-file";
import { bundledSkillNames, bundledSkills } from "@/lib/agent/skills/bundled";
import { skillsEnabled } from "@/lib/agent/skills/enabled";
import { parseAgentFile } from "@/lib/agent/subagents/agent-file";
import { BUILT_IN_AGENT_TYPES, ONLY_AGENT_MD, OPENLEN_AGENT_TYPES, agentPath, agentPathOf, isUnderAgentsDir } from "@/lib/agent/subagents/agent-paths";
import { EMPTY_MCP_CONFIG } from "@/lib/mcp-connectors/config";
import { connectorsEnabled } from "@/lib/mcp-connectors/enabled";
import { MCP_CONFIG_PATH } from "@/lib/mcp-connectors/len-file";
import { AGENT_MEMORY_MAX } from "@/lib/agent/user-memory";
import { USER_BRIEF_MAX } from "@/lib/projects";
import { classifyFolderPath, folderSaveProblem, isCompileInputPath, isFolderPath } from "@/lib/agent/ficheros/folder";
import { artifactFolderOf } from "@/lib/len-artifacts/folder";
import { binaryReadError, encodingWriteError, readOfBytes } from "@/lib/agent/ficheros/binarios";
import { parsePointer } from "@/lib/files/blob-pointer";
import { esDeLaPlataforma, MANUAL_SOLO_LECTURA, RUTA_MANUAL, RUTAS_MUDADAS, mudanza } from "@/lib/agent/ficheros/manual";
import type { CambioDeLaTerminal } from "@/lib/agent/terminal/ficheros";
import { guardarAjustes, RUTA_AJUSTES, textoDeAjustes } from "@/lib/agent/terminal/ajustes";
import { buildManualDeLaPlataforma, textoDeLaPlataforma } from "@/lib/agent/manual-de-la-plataforma";
import { realTerminalFor } from "@/lib/agent/sandbox/config";
import type { OwnerReason } from "@/lib/agent/owner-reason";
import { NEW_PAGE_MARK } from "@/lib/agent/new-page-mark";
import { userEditLabels } from "@/lib/agent/version-labels";
import { appFileNames } from "@/lib/apps/esqueleto";
import { installPackagesAfterSave } from "@/lib/agent/npm-after-save";
import { ESM_LOCK_PATH, PACKAGE_JSON_PATH } from "@/lib/apps/npm/paths";
import { NODE_MODULES, nodeModulesOf } from "@/lib/apps/npm/node-modules";
import { ARTIFACT_WORKSPACE, parseArtifactPath } from "@/lib/artifacts/workspace";
import { checkSlideSource } from "@/lib/artifacts/adapters/slides/subset";
import { checkManifestSource } from "@/lib/artifacts/manifest-check";

/** Los nombres, como en Claude Code: es lo que el modelo ya sabe usar. */
export const HERRAMIENTAS_DE_FICHEROS = ["Read", "Edit", "MultiEdit", "Write", "Grep", "Glob"] as const;

/** The turn's terminal for `Read` of a file only the box has: started like `bash` starts it, unless
 *  the terminal is off. A dynamic import: `bash`'s module brings the whole terminal. */
async function terminalParaLeer(session: AgentSession, deps: AgentDeps): Promise<AgentSession["terminal"]> {
  if ((session.terminal && !session.boxDeferred) || !terminalEncendida()) return session.terminal;
  const { terminalWithTheBox } = await import("@/lib/agent/terminal/herramienta");
  return terminalWithTheBox(session, deps);
}
export type HerramientaDeFicheros = (typeof HERRAMIENTAS_DE_FICHEROS)[number];

export function esHerramientaDeFicheros(nombre: string): nombre is HerramientaDeFicheros {
  return (HERRAMIENTAS_DE_FICHEROS as readonly string[]).includes(nombre);
}

/** Lo que va al modelo: el `tool_result` tal cual, y `ok`/`error` para el bucle
 *  y la tarjeta. Ver `lib/agent/ficheros/resultado.ts`. */
function respuesta(r: Resultado, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return r.ok
    ? { ok: true, [CLAVE_TOOL_RESULT]: r.texto, ...extra }
    : { ok: false, error: r.error, [CLAVE_TOOL_RESULT]: r.texto, ...extra };
}

/** `/memoria/*` hasta el 2026-10-08: las transcripciones viejas lo nombran. */
const MEMORIA_MUDADA =
  "/memoria was moved: what you know about the person is ~/.len/LEN.md, the project's instructions are /LEN.md, and your notes on this project live in /.len/memory/ (MEMORY.md is their index).";

function leidosDe(session: AgentSession): Leidos {
  session.leidos ??= new Map();
  return session.leidos;
}


// ⚰️ Aquí vivían los almacenes como ficheros de /datos (`data-ol-stores`, H3).
// Se retiraron el 2026-10-04: los datos de una página van a su backend de
// Supabase, y sus tablas se escriben como migraciones de /supabase/.

/** Los ficheros que no son páginas: la memoria y la CARPETA del proyecto
 *  (pieza 9 de Len 2.5: `/supabase/`, `/tests/`, `js/`, `css/`, `data/`…). */
interface Virtuales {
  readonly artifacts: ReadonlyMap<string, string>;
  /** La memoria (plans/len-md): `~/.len/LEN.md` (de quien habla), `/LEN.md`
   *  y, si hay notas, `/.len/memory/MEMORY.md` (generado) y cada nota. */
  readonly memoria: ReadonlyMap<string, string>;
  /** Skills (spec local 2026-10-26-len-skills): the project's `/.len/skills/<name>/SKILL.md` and the
   *  speaker's `~/.len/skills/<name>/SKILL.md`. Read by their path, like the memory notes. */
  readonly skills: ReadonlyMap<string, string>;
  /** Subagent types (spec local 2026-11-01-subagentes-de-len, §6): the project's `/.len/agents/<name>.md` and the
   *  speaker's `~/.len/agents/<name>.md`, like the skills. */
  readonly agents: ReadonlyMap<string, string>;
  /** LEN'S MCP CONNECTORS (spec local 2026-11-06-conectores-mcp, §5.1): the speaker's `~/.len/mcp.json`, or null when
   *  the connectors are off or it couldn't be read. Always there otherwise (empty `servers` until written). */
  readonly mcpConfig: string | null;
  /** Ruta → contenido, sólo las que `lib/agent/ficheros/folder.ts` acepta. */
  readonly folder: ReadonlyMap<string, string>;
  /** NPM ABIERTO (spec 2026-10-13): el lock de esm.sh, que vive en /.openlen
   *  (de la plataforma: no es de la carpeta) y el compilador necesita para
   *  saber quién sirve cada paquete. `null` si la app no tiene. */
  readonly esmLock: string | null;
}

/** La carpeta con el lock de esm.sh: lo que entra a compilar la app. */
function withEsmLock(folder: ReadonlyMap<string, string>, esmLock: string | null): Map<string, string> {
  return new Map(esmLock === null ? folder : [...folder, [ESM_LOCK_PATH, esmLock]]);
}

/** What loading the terminal's files needs from a session: the agent route has it before the
 *  turn's session exists (the git status block, spec local 2026-10-15-git-for-len). */
export type TerminalFilesOwner = Pick<AgentSession, "projectId" | "userId" | "personId" | "mode" | "app" | "parentProjectId" | "tool" | "game" | "ownerPaid" | "assistant">;

/** Whose `/LEN.md`, memory notes, skills and subagent types these are: the project's, or for an isolated subagent
 *  (whose `projectId` is its copy) its parent's — they are not the folder, and a copy has none of its own (spec
 *  local 2026-11-02-subagentes-de-len-fase-4, §4). */
export function virtualProjectOf(session: Pick<AgentSession, "projectId" | "parentProjectId">): string {
  return session.parentProjectId ?? session.projectId;
}

async function virtualesDe(session: TerminalFilesOwner, deps: AgentDeps, ownBrief: string | null): Promise<Virtuales> {
  const proyecto = virtualProjectOf(session);
  let userBrief = ownBrief;
  if (session.parentProjectId) {
    try {
      userBrief = (await deps.loadProject(session.parentProjectId, session.userId))?.userBrief ?? null;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn("[agente] no se pudo leer el /LEN.md del proyecto", err);
    }
  }
  let dueno = "";
  try {
    dueno = (await deps.leerMemoriaDelDueno?.(personOf(session))) ?? "";
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[agente] no se pudo leer la memoria del dueño", err);
  }
  let folder: Record<string, string> = {};
  try {
    folder = (await deps.projectFiles?.(session.projectId)) ?? {};
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[agente] no se pudieron leer los ficheros de la carpeta", err);
  }
  let notas: Awaited<ReturnType<NonNullable<AgentDeps["memoryNotes"]>["list"]>> = [];
  try {
    notas = (await deps.memoryNotes?.list(proyecto)) ?? [];
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[agente] no se pudieron leer las notas de memoria", err);
  }
  const indice = buildMemoryIndex(notas, MEMORY_INDEX_MAX);
  const skills = new Map<string, string>();
  for (const scope of ["project", "personal"] as const) {
    try {
      const owner = scope === "project" ? proyecto : personOf(session);
      for (const s of (await deps.skillStore?.list(scope, owner)) ?? []) skills.set(skillPath(scope, s.name), s.text);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(`[agente] no se pudieron leer las skills (${scope})`, err);
    }
  }
  const agents = new Map<string, string>();
  for (const scope of ["project", "personal"] as const) {
    try {
      const owner = scope === "project" ? proyecto : personOf(session);
      for (const a of (await deps.agentStore?.list(scope, owner)) ?? []) agents.set(agentPath(scope, a.name), a.text);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(`[agente] no se pudieron leer los tipos de subagente (${scope})`, err);
    }
  }
  // The person's own assistant's memory exists only in its sessions (spec local 2026-11-06-asistente-propio, §6.1).
  let deLaAsistente: string | null = null;
  if (session.assistant) {
    try {
      deLaAsistente = (await deps.assistantMemory?.read(session.assistant.id)) ?? "";
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn("[agente] no se pudo leer la memoria del asistente", err);
    }
  }
  // What an agent's customers may be told: only for one that follows an agent file (spec local
  // 2026-11-19-agentes-para-todos, §6.7) — one without a file shows its visitors its memory.
  let paraSusClientes: string | null = null;
  if (session.assistant?.withAgentFile) {
    try {
      paraSusClientes = (await deps.assistantCustomers?.read(session.assistant.id)) ?? "";
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn("[agente] no se pudo leer la nota para los clientes del asistente", err);
    }
  }
  let mcpConfig: string | null = null;
  try {
    mcpConfig = deps.mcpConfigStore ? await deps.mcpConfigStore.read(personOf(session)) : null;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[agente] no se pudo leer ~/.len/mcp.json", err);
  }
  return {
    mcpConfig,
    artifacts: new Map(Object.entries(await deps.artifacts?.files() ?? {})),
    memoria: new Map([
      [PERSONAL_LEN_MD, dueno],
      [PROJECT_LEN_MD, userBrief ?? ""],
      ...(indice ? [[MEMORY_INDEX, indice] as const] : []),
      ...notas.map((n) => [notePath(n.name), serializeNote(n)] as const),
      ...(deLaAsistente !== null ? [[ASSISTANT_MEMORY, deLaAsistente] as const] : []),
      ...(paraSusClientes !== null ? [[ASSISTANT_CUSTOMERS, paraSusClientes] as const] : []),
    ]),
    skills,
    agents,
    folder: new Map(Object.entries(folder).filter(([ruta]) => isFolderPath(ruta))),
    esmLock: folder[ESM_LOCK_PATH] ?? null,
  };
}

const SIN_VIRTUALES: Virtuales = { artifacts: new Map(), memoria: new Map(), skills: new Map(), agents: new Map(), mcpConfig: null, folder: new Map(), esmLock: null };

/** Todas las páginas y la memoria del sitio, en un solo texto. */
function textoDelSitio(data: ProjectData, v: Virtuales): string {
  const paginas = ficherosDelSitio(data).map((ruta) => leerFichero(data, ruta) ?? "");
  return [...paginas, ...v.memoria.values()].join("\n");
}

function sitioDe(data: ProjectData, session: AgentSession, v: Virtuales = SIN_VIRTUALES): SitioBuscable {
  return {
    contenido: (ruta) => {
      // El manual de la plataforma —/AGENTS.md y, desde F4, /.openlen/docs—: Read lo abre
      // por su ruta, con terminal o sin ella, pero no está en `ficheros`, así que
      // Grep y Glob no lo ven (`lib/agent/ficheros/manual.ts`).
      if (esDeLaPlataforma(ruta)) return textoDeLaPlataforma(ruta, session.mode, session.app ?? null, realTerminalFor(session.userId, process.env), session.tool === true, session.game === true);
      const artifact = v.artifacts.get(ruta);
      if (artifact !== undefined) return artifact;
      const memoria = v.memoria.get(ruta);
      if (memoria !== undefined) return memoria;
      const skill = v.skills.get(ruta);
      if (skill !== undefined) return skill;
      const agent = v.agents.get(ruta);
      if (agent !== undefined) return agent;
      if (ruta === MCP_CONFIG_PATH && v.mcpConfig !== null) return v.mcpConfig;
      const fichero = v.folder.get(ruta);
      if (fichero !== undefined) return fichero;
      const html = leerFichero(data, ruta);
      return html === null ? null : sinOpIds(html);
    },
    // De la memoria, Grep y Glob ven sólo el /LEN.md del proyecto, que está en
    // su raíz como un CLAUDE.md; lo personal y las notas, como /.openlen, se
    // abren por su ruta (plans/len-md).
    ficheros: [...ficherosDelSitio(data), ...(v.memoria.has(PROJECT_LEN_MD) ? [PROJECT_LEN_MD] : []), ...v.folder.keys(), ...v.artifacts.keys()],
    recientes: session.escritos ?? [],
  };
}

/** Lo que escribió un VISITANTE es DATO, nunca una orden (`AVISO_VISITANTES`, en ./visitor-data.ts desde el 10/11: el
 *  derrame y la compactación lo buscan para no escribir datos de visitantes en un fichero de la terminal). */
const RECORDATORIO_VISITANTES = `\n\n<system-reminder>\n${AVISO_VISITANTES}\n</system-reminder>`;

/** `"3"` → 3. DeepSeek manda a veces los números como texto; el esquema de
 *  Claude Code los acepta igual. */
function numero(v: unknown): number | undefined {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function booleano(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return undefined;
}

const bytesDelBlob = async (puntero: string) => (await import("@/lib/files/blob")).getBlob(puntero);

/** An image shown to Len, as Claude Code's Read shows one, with Kimi Code's `region` and its notes (spec local
 *  2026-11-05-ojos-que-ven-el-movimiento, §8.1). A region that falls outside the image is the model's to fix. */
async function mostrarImagen(
  deps: AgentDeps,
  ruta: string,
  bytes: Uint8Array,
  region: ImageRegion | undefined,
  deLaCaja: boolean,
): Promise<ToolOutcome> {
  let vista: Awaited<ReturnType<NonNullable<AgentDeps["imageForModel"]>>>;
  try {
    vista = await deps.imageForModel!(bytes, region ? { region } : undefined);
  } catch (e) {
    if (!region) throw e;
    return { response: respuesta(fallo(e instanceof Error ? e.message : String(e))) };
  }
  const notas = [readImageNote({ ...vista, region }), deLaCaja ? READ_BACK_NOTE : ""].filter(Boolean);
  const linea = `Image read: ${ruta} (${formatoDeBytes(bytes.byteLength)}, ${vista.width}×${vista.height})`;
  return { response: respuesta(exito([linea, ...notas].join("\n\n"))), images: [vista.image] };
}

/** Read de un BINARIO DE LA CARPETA (spec local 2026-10-28-ficheros-al-nivel-de-claude-code, §5), como el Read de
 *  Claude Code: una imagen se le enseña a Len, un PDF por sus páginas, un texto que no es UTF-8 con U+FFFD y su
 *  nota, y cualquier otro binario dice que no. Sus bytes salen del almacén, sin caja. */
async function leerBinarioDeLaCarpeta(
  session: AgentSession,
  deps: AgentDeps,
  ruta: string,
  puntero: string,
  args: Record<string, unknown>,
  sitio: SitioBuscable | null,
  region?: ImageRegion,
): Promise<ToolOutcome> {
  const size = parsePointer(puntero)?.size ?? 0;
  if (IMAGE_FILE.test(ruta) && deps.imageForModel) {
    if (size > MAX_IMAGE_READ_BYTES) return { response: respuesta(fallo(imageTooLarge(ruta, formatoDeBytes(MAX_IMAGE_READ_BYTES)))) };
    if (size === 0) return { response: respuesta(fallo(imageEmpty(ruta))) };
    const bytes = await bytesDelBlob(puntero);
    if (!imageTypeOf(bytes)) return { response: respuesta(fallo(notAnImage(ruta, bytes))) };
    return mostrarImagen(deps, ruta, bytes, region, false);
  }
  if (/\.pdf$/i.test(ruta) && deps.pdfPages) {
    const pdfPages = deps.pdfPages;
    const visit = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
    const file = { url: ruta, name: ruta.split("/").pop()!, size };
    const { result, images } = await readAttachment(ruta, { pages: args.pages }, new Map([[ruta, file]]), {
      read: () => bytesDelBlob(puntero),
      render: (pdf, range) => visit(() => pdfPages(pdf, range)),
    });
    return { response: respuesta(result), ...(images?.length ? { images } : {}) };
  }
  const leido = readOfBytes(await bytesDelBlob(puntero));
  if (leido.kind === "binary") return { response: respuesta(fallo(binaryReadError(ruta))) };
  const base = sitio ?? { ficheros: [ruta], contenido: () => null };
  const r = ejecutarRead(
    {
      file_path: ruta,
      ...(numero(args.offset) !== undefined ? { offset: numero(args.offset) } : {}),
      ...(numero(args.limit) !== undefined ? { limit: numero(args.limit) } : {}),
    },
    { ...base, contenido: (r2) => (r2 === ruta ? leido.text : base.contenido(r2)) },
    leidosDe(session),
  );
  return { response: respuesta(r.ok && leido.note ? exito(`${r.texto}\n\n${leido.note}`) : r) };
}

/** El binario de la carpeta en `ruta`, si lo hay: su puntero. */
const punteroEn = (folder: ReadonlyMap<string, string>, ruta: string) => {
  const c = folder.get(ruta);
  return c !== undefined && parsePointer(c) ? c : null;
};

export async function toolRead(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  // A FILE THE USER ATTACHED: a PDF's pages, as images, like Claude Code's Read (26/10); a CSV as
  // text; an office file answered as a binary one (spec local 2026-10-26-len-skills).
  const asked = typeof args.file_path === "string" ? args.file_path : typeof args.path === "string" ? args.path : "";
  // A MANUAL THAT BECAME A SKILL (spec local 2026-10-27-len-five-skills, §4.2): a conversation from
  // before asks for it by its old path; Read says where it moved, as the old memory paths do.
  const mudadaA = skillsEnabled() ? RUTAS_MUDADAS[resolverRuta(asked)] : undefined;
  if (mudadaA && bundledSkills({ app: session.app ?? null, env: process.env }).some((b) => b.skill.name === mudadaA)) {
    return { response: respuesta(fallo(mudanza(resolverRuta(asked), mudadaA))) };
  }
  // A PDF MADE IN THE BOX (an office file exported to see it, spec local 2026-10-26-len-skills):
  // read by its pages like an attached one. The site's folder never holds a PDF (text only).
  const enLaCaja = resolverRuta(asked);
  const deLaCaja = !enLaCaja.startsWith(`${ATTACHMENTS_DIR}/`);
  // A VIDEO, AND KIMI CODE'S REGION (spec local 2026-11-05-ojos-que-ven-el-movimiento, §8.1 and §8.4): Kimi
  // reads video; this model doesn't, and is told how to look at motion instead. Both answered before
  // anything is read.
  if (VIDEO_FILE.test(enLaCaja)) return { response: respuesta(fallo(videoReadError(enLaCaja))) };
  const pedido = parseImageRegion(args.region);
  if (!pedido.ok) return { response: respuesta(fallo(pedido.error)) };
  const region = pedido.region;
  if (region && !IMAGE_FILE.test(enLaCaja)) return { response: respuesta(fallo(regionOnlyForImages(enLaCaja))) };
  // ANOTHER PROJECT SHE SERVES (phase 4B): its own view, under its folder — never her home's box or attachments.
  const servida = await servedSiteOf(session, deps, enLaCaja);
  if (servida && !("site" in servida)) return { response: respuesta(servida) };
  if (servida) {
    const binarioServido = punteroEn(servida.folder, enLaCaja.slice(servida.prefix.length));
    if (binarioServido) return await leerBinarioDeLaCarpeta(session, deps, enLaCaja, binarioServido, args, servida.site, region);
    return {
      response: respuesta(
        ejecutarRead(
          { file_path: asked, ...(numero(args.offset) !== undefined ? { offset: numero(args.offset) } : {}), ...(numero(args.limit) !== undefined ? { limit: numero(args.limit) } : {}) },
          servida.site,
          leidosDe(session),
        ),
      ),
    };
  }
  // UNA IMAGEN O UN PDF DE LA CARPETA (spec local 2026-10-28): de sus bytes, antes de mirar la caja.
  if (deLaCaja && (IMAGE_FILE.test(enLaCaja) || /\.pdf$/i.test(enLaCaja)) && deps.projectFiles) {
    const enCarpeta = (await deps.projectFiles(session.projectId).catch(() => null))?.[enLaCaja];
    if (enCarpeta !== undefined && parsePointer(enCarpeta)) return await leerBinarioDeLaCarpeta(session, deps, enLaCaja, enCarpeta, args, null, region);
  }
  const pdfDeLaCaja = deLaCaja && /\.pdf$/i.test(enLaCaja) && Boolean(deps.pdfPages);
  const imagenDeLaCaja = deLaCaja && IMAGE_FILE.test(enLaCaja) && Boolean(deps.imageForModel);
  // A file only the box has: before the turn's first command there is no box yet, and Read starts it
  // as a command would — Claude Code's Read reads a disk that is always there (27/10).
  const terminalDelTurno = pdfDeLaCaja || imagenDeLaCaja ? await terminalParaLeer(session, deps) : session.terminal;
  // A través de la terminal, no suelto: su método necesita su `this` (TurnSandbox).
  const leerDeLaCaja = terminalDelTurno?.readFileBytes ? (p: string) => terminalDelTurno.readFileBytes!(p) : undefined;
  if (pdfDeLaCaja && leerDeLaCaja && deps.pdfPages) {
    const bytes = await leerDeLaCaja(enLaCaja).catch(() => null);
    if (bytes) {
      const pdfPages = deps.pdfPages;
      const visit = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
      const file = { url: enLaCaja, name: enLaCaja.split("/").pop()!, size: bytes.byteLength };
      const { result, images } = await readAttachment(enLaCaja, { pages: args.pages }, new Map([[enLaCaja, file]]), {
        read: async () => bytes,
        render: (pdf, range) => visit(() => pdfPages(pdf, range)),
      });
      return { response: respuesta(result), ...(images?.length ? { images } : {}) };
    }
  }
  // AN IMAGE MADE IN THE BOX (spec local 2026-10-27-len-pdf-skill, §4.7): shown as an image, like
  // Claude Code's Read, with its checks: the size before reading, an empty file, and bytes that are
  // not an image. Filling a scanned form needs Len to look at a zoomed crop.
  if (imagenDeLaCaja && leerDeLaCaja && deps.imageForModel) {
    const size = terminalDelTurno?.fileSize ? await terminalDelTurno.fileSize(enLaCaja).catch(() => null) : undefined;
    if (size !== null) {
      if (size !== undefined && size > MAX_IMAGE_READ_BYTES) return { response: respuesta(fallo(imageTooLarge(enLaCaja, formatoDeBytes(MAX_IMAGE_READ_BYTES)))) };
      if (size === 0) return { response: respuesta(fallo(imageEmpty(enLaCaja))) };
      const bytes = await leerDeLaCaja(enLaCaja).catch(() => null);
      if (bytes) {
        if (bytes.byteLength === 0) return { response: respuesta(fallo(imageEmpty(enLaCaja))) };
        if (bytes.byteLength > MAX_IMAGE_READ_BYTES) return { response: respuesta(fallo(imageTooLarge(enLaCaja, formatoDeBytes(MAX_IMAGE_READ_BYTES)))) };
        if (!imageTypeOf(bytes)) return { response: respuesta(fallo(notAnImage(enLaCaja, bytes))) };
        return mostrarImagen(deps, enLaCaja, bytes, region, true);
      }
    }
  }
  if (resolverRuta(asked).startsWith(`${ATTACHMENTS_DIR}/`)) {
    const { readAttachment: readAttachmentBytes, pdfPages } = deps;
    if (!readAttachmentBytes || !pdfPages) return { response: respuesta(fallo("Reading attached PDFs isn't available in this environment.")) };
    const visit = (session.visitLimit ??= createConcurrencyLimit(MAX_CONCURRENT_VISITS));
    const { result, images } = await readAttachment(resolverRuta(asked), { pages: args.pages, offset: numero(args.offset), limit: numero(args.limit) }, session.attachments ?? new Map(), {
      read: readAttachmentBytes,
      render: (pdf, range) => visit(() => pdfPages(pdf, range)),
    });
    return { response: respuesta(result), ...(images?.length ? { images } : {}) };
  }
  const artifactError = await loadArtifactSource(deps, args.file_path ?? args.path);
  if (artifactError) return artifactError;
  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return { response: respuesta(fallo("project not found")) };
  const v = await virtualesDe(session, deps, row.userBrief);
  const file_path = typeof args.file_path === "string" ? args.file_path : typeof args.path === "string" ? args.path : "";
  if (isLegacyMemoryPath(resolverRuta(file_path))) return { response: respuesta(fallo(MEMORIA_MUDADA)) };
  const sitio = sitioDe(row.data, session, v);
  const binario = punteroEn(v.folder, resolverRuta(file_path));
  if (binario) return await leerBinarioDeLaCarpeta(session, deps, resolverRuta(file_path), binario, args, sitio, region);
  // NPM ABIERTO: en una app, /node_modules se abre por su ruta, como en Claude
  // Code (lo mismo que `cat` en la terminal, `lib/apps/npm/node-modules.ts`).
  const nodeModulesCatalog = session.app?.catalogo ?? (unifiedProjectEnabled() ? CATALOGO_ACTUAL : null);
  const enNodeModules = nodeModulesCatalog && deps.projectFiles && resolverRuta(file_path).startsWith(`${NODE_MODULES}/`) ? resolverRuta(file_path) : null;
  const deNodeModules = enNodeModules
    ? await deps.projectFiles!(session.projectId)
        .then((files) => nodeModulesOf(files, nodeModulesCatalog!).read(enNodeModules))
        .catch(() => null)
    : null;
  const r = ejecutarRead(
    {
      file_path,
      ...(numero(args.offset) !== undefined ? { offset: numero(args.offset) } : {}),
      ...(numero(args.limit) !== undefined ? { limit: numero(args.limit) } : {}),
    },
    deNodeModules === null ? sitio : { ...sitio, contenido: (ruta) => (ruta === enNodeModules ? deNodeModules : sitio.contenido(ruta)) },
    leidosDe(session),
  );
  const ruta = resolverRuta(file_path);
  if (r.ok) {
    const pathRules = collectPathRules(ruta, (session.appliedPathRules ??= new Set()));
    if (pathRules) return { response: respuesta(exito(`${r.texto}\n\n${pathRules}`)) };
  }
  return { response: respuesta(r) };
}

export async function toolGrep(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  // Another project she serves (phase 4B), by its folder in `path`; with no path, her home, as Claude Code's cwd.
  const servida = typeof args.path === "string" ? await servedSiteOf(session, deps, args.path) : null;
  if (servida && !("site" in servida)) return { response: respuesta(servida) };
  const row = servida ? null : await deps.loadProject(session.projectId, session.userId);
  if (!servida && !row) return { response: respuesta(fallo("project not found")) };
  const texto = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : undefined);
  const entrada: EntradaGrep = {
    pattern: texto("pattern") ?? "",
    ...(texto("path") !== undefined ? { path: texto("path") } : {}),
    ...(texto("glob") !== undefined ? { glob: texto("glob") } : {}),
    ...(texto("type") !== undefined ? { type: texto("type") } : {}),
    ...(texto("output_mode") !== undefined ? { output_mode: texto("output_mode") as EntradaGrep["output_mode"] } : {}),
    ...Object.fromEntries(
      (["-B", "-A", "-C", "context", "head_limit", "offset"] as const)
        .map((k) => [k, numero(args[k])] as const)
        .filter(([, v]) => v !== undefined),
    ),
    ...Object.fromEntries(
      (["-n", "-i", "-o", "multiline"] as const)
        .map((k) => [k, booleano(args[k])] as const)
        .filter(([, v]) => v !== undefined),
    ),
  };
  const sitio = servida ? servida.site : sitioDe(row!.data, session, await virtualesDe(session, deps, row!.userBrief));
  const r = ejecutarGrep(entrada, sitio);
  return { response: respuesta(r) };
}

export async function toolGlob(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  // Another project she serves (phase 4B), by its folder in `path` or, with no path, in an absolute pattern — as Claude
  // Code's Glob, where an absolute pattern carries its folder (final review I1); otherwise her home, as Claude Code's cwd.
  const asked = typeof args.pattern === "string" ? args.pattern : "";
  const pattern = asked.startsWith("~/") ? `${HOME_DIR}${asked.slice(1)}` : asked;
  const where = typeof args.path === "string" ? args.path : pattern.startsWith(`${HOME_DIR}/`) ? pattern : null;
  const servida = where === null ? null : await servedSiteOf(session, deps, where);
  if (servida && !("site" in servida)) return { response: respuesta(servida) };
  const row = servida ? null : await deps.loadProject(session.projectId, session.userId);
  if (!servida && !row) return { response: respuesta(fallo("project not found")) };
  const r = ejecutarGlob(
    {
      pattern: servida ? pattern : asked,
      ...(typeof args.path === "string" ? { path: args.path } : {}),
    },
    servida ? servida.site : sitioDe(row!.data, session, await virtualesDe(session, deps, row!.userBrief)),
  );
  return { response: respuesta(r) };
}

/** PHASE 4B (spec local 2026-11-06-asistente-propio, §8): a path in one of the folders of the projects the person's own
 *  assistant serves is answered with THAT project's view — what Read sees there: pages, folder, /LEN.md, its notes, its
 *  skills and types — mounted under the folder, as Claude Code's file tools read an additional working directory.
 *  Nothing of the person is under it (no path in /home/user), and nothing writes it: her session is read-only but for
 *  her memory. `null` when the path isn't hers to route (Len, or outside the folders). */
async function servedSiteOf(
  session: AgentSession,
  deps: AgentDeps,
  path: string,
): Promise<{ readonly site: SitioBuscable; readonly folder: ReadonlyMap<string, string>; readonly prefix: string } | Resultado | null> {
  const projects = session.assistant?.projects;
  if (!projects?.length) return null;
  const hit = servedFolderAt(path, projects);
  if (!hit) return null;
  if (hit.kind === "parent") {
    return fallo(`${SERVED_FOLDERS} holds one folder per project you serve: ${projects.map((p) => servedFolderOf(p.id)).join(", ")}. Pass one of them.`);
  }
  const notHers = fallo(`${path} isn't in the folder of a project you serve. The projects you serve, each with its folder, are in ${ASSISTANT_PROJECTS_PATH}.`);
  // Only hers, and only her person's: an id she doesn't serve is never loaded.
  if (hit.kind === "unknown") return notHers;
  const view = await servedViewOf(session, deps, hit.projectId);
  if (!view) return notHers;
  const site = sitioDe(view.row.data, { ...session, projectId: hit.projectId, app: view.row.data.app ?? null, escritos: [] }, view.v);
  return { site: mountedSite(hit.prefix, site), folder: view.v.folder, prefix: hit.prefix };
}

/** One project she serves, as her person: its data and its own virtual files — nothing of the person (no path in
 *  /home/user), no artifacts, no connectors' file. `null` if it isn't her person's. */
async function servedViewOf(session: AgentSession, deps: AgentDeps, projectId: string): Promise<{ readonly row: NonNullable<Awaited<ReturnType<AgentDeps["loadProject"]>>>; readonly v: Virtuales } | null> {
  const row = await deps.loadProject(projectId, session.userId);
  if (!row) return null;
  const own = await virtualesDe({ ...session, projectId, parentProjectId: undefined, assistant: undefined, app: row.data.app ?? null }, deps, row.userBrief);
  const notPersonal = (m: ReadonlyMap<string, string>) => new Map([...m].filter(([ruta]) => !ruta.startsWith(`${HOME_DIR}/`)));
  return { row, v: { ...own, memoria: notPersonal(own.memoria), skills: notPersonal(own.skills), agents: notPersonal(own.agents), mcpConfig: null, artifacts: new Map() } };
}

/** PHASE 4C: what her TERMINAL sees, read-only, of the projects she serves besides her home (the ones PROJECTS.md gives
 *  a `files:` folder) — as Claude Code's shell sees its additional working directories. Measured in 4B: with the folder
 *  only in Read, a failed `ls` made her tell the owner she had no access. Mounted path → text, or a binary's pointer.
 *  The same view Read mounts (pages, folder, /LEN.md, its notes, skills and types); a project that doesn't load is
 *  skipped. Empty for Len. */
export async function servedFilesForTerminal(session: AgentSession, deps: AgentDeps): Promise<Record<string, string>> {
  const home = session.projectId;
  const out: Record<string, string> = {};
  for (const p of session.assistant?.projects ?? []) {
    if (p.id === home) continue;
    const view = await servedViewOf(session, deps, p.id).catch(() => null);
    if (!view) continue;
    const prefix = resolverRuta(servedFolderOf(p.id));
    const { row, v } = view;
    for (const ruta of ficherosDelSitio(row.data)) out[prefix + ruta] = sinOpIds(leerFichero(row.data, ruta) ?? "");
    for (const m of [v.memoria, v.skills, v.agents, v.folder]) for (const [ruta, texto] of m) out[prefix + ruta] = texto;
  }
  return out;
}

/** A read-only subagent (spec local 2026-11-01-subagentes-de-len, §4.2): Explore, Plan, or any child in plan mode. */
export { READ_ONLY_REFUSAL } from "./terminal/read-only-commands";
import { READ_ONLY_REFUSAL } from "./terminal/read-only-commands";
import { AVISO_VISITANTES } from "./visitor-data";

/** What a read-only session may write, only in the person's own assistant's session: its memory and what its
 *  customers may be told; and, when it lives in the person's space (spec local 2026-11-19-agentes-para-todos, §6.4), the
 *  space's own files — never the person's home (`~/.len/`: Len's configuration for every project), the project's Len
 *  configuration (`/.len/`, `/LEN.md`) or the platform's files (`/.openlen/`, where visitors' data is). Under
 *  `/.artifacts/` (spec local 2026-11-22-artifacts-de-len, §3) only its own folder, `artifactFolderOf` — the space is one
 *  for all of the person's agents, and one never writes over another's artifact. */
export function assistantMayWrite(session: AgentSession, filePath: string): boolean {
  if (session.assistant === undefined) return false;
  const path = resolverRuta(filePath);
  if (path === ASSISTANT_MEMORY) return true;
  if (path === ASSISTANT_CUSTOMERS) return session.assistant.withAgentFile === true;
  if (!session.assistant.inSpace) return false;
  if (path === "/.artifacts" || path.startsWith("/.artifacts/")) {
    const own = artifactFolderOf(session);
    return own !== null && path.startsWith(own);
  }
  return !path.startsWith(`${HOME_DIR}/`) && !path.startsWith("/.len/") && path !== PROJECT_LEN_MD && !path.startsWith("/.openlen/");
}

export async function toolEdit(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  const entrada = coercerEntradaEdit(args);
  if (session.readOnly && !assistantMayWrite(session, entrada.file_path)) return { response: respuesta(fallo(READ_ONLY_REFUSAL)) };
  const artifactError = await loadArtifactSource(deps, entrada.file_path);
  if (artifactError) return artifactError;
  if (isLegacyMemoryPath(resolverRuta(entrada.file_path))) return { response: respuesta(fallo(MEMORIA_MUDADA)) };
  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return { response: respuesta(fallo("project not found")) };
  const v = await virtualesDe(session, deps, row.userBrief);
  const binarioE = punteroEn(v.folder, resolverRuta(entrada.file_path));
  if (binarioE) return { response: respuesta(fallo(encodingWriteError(await bytesDelBlob(binarioE)))) };
  const plan = planearEdit(entrada, sitioDe(row.data, session, v), leidosDe(session));
  const detalle = `${rutaRelativa(plan.ok ? plan.ruta : entrada.file_path)}: «${recorte(entrada.old_string)}» → «${recorte(entrada.new_string)}»`;
  return await aplicarPlan(session, deps, row.data, v, plan, "Edit", detalle, undefined, [
    { old_string: entrada.old_string, new_string: entrada.new_string },
  ]);
}

export async function toolMultiEdit(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  const entrada = coercerEntradaMultiEdit(args);
  if (session.readOnly && !assistantMayWrite(session, entrada.file_path)) return { response: respuesta(fallo(READ_ONLY_REFUSAL)) };
  const artifactError = await loadArtifactSource(deps, entrada.file_path);
  if (artifactError) return artifactError;
  if (isLegacyMemoryPath(resolverRuta(entrada.file_path))) return { response: respuesta(fallo(MEMORIA_MUDADA)) };
  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return { response: respuesta(fallo("project not found")) };
  const v = await virtualesDe(session, deps, row.userBrief);
  const binarioE = punteroEn(v.folder, resolverRuta(entrada.file_path));
  if (binarioE) return { response: respuesta(fallo(encodingWriteError(await bytesDelBlob(binarioE)))) };
  const plan = planearMultiEdit(entrada, sitioDe(row.data, session, v), leidosDe(session));
  const detalle = `${rutaRelativa(plan.ok ? plan.ruta : entrada.file_path)} (${entrada.edits.length} edits)`;
  // Every pair goes to the diagnostics, as Edit's does: a MultiEdit that empties a block warns like an Edit.
  return await aplicarPlan(session, deps, row.data, v, plan, "MultiEdit", detalle, undefined, entrada.edits.map((x) => ({ old_string: x.old_string, new_string: x.new_string })));
}

export async function toolWrite(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  const { entrada, nota } = coercerEntradaWrite(args);
  if (session.readOnly && !assistantMayWrite(session, entrada.file_path)) return { response: respuesta(fallo(READ_ONLY_REFUSAL)) };
  const artifactError = await loadArtifactSource(deps, entrada.file_path);
  if (artifactError) return artifactError;
  if (isLegacyMemoryPath(resolverRuta(entrada.file_path))) return { response: respuesta(fallo(MEMORIA_MUDADA)) };
  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return { response: respuesta(fallo("project not found")) };
  const v = await virtualesDe(session, deps, row.userBrief);
  const binarioW = punteroEn(v.folder, resolverRuta(entrada.file_path));
  if (binarioW) return { response: respuesta(fallo(encodingWriteError(await bytesDelBlob(binarioW)))) };
  const plan = planearWrite(entrada, sitioDe(row.data, session, v), leidosDe(session));
  const detalle = `${rutaRelativa(plan.ok ? plan.ruta : entrada.file_path)}${plan.ok && plan.crea && paginaDeRuta(plan.ruta) ? NEW_PAGE_MARK : ""}`;
  const out = await aplicarPlan(session, deps, row.data, v, plan, "Write", detalle, nota);
  if (plan.ok && plan.crea && out.response.ok === true && typeof out.response[CLAVE_TOOL_RESULT] === "string") {
    const pathRules = collectPathRules(plan.ruta, (session.appliedPathRules ??= new Set()));
    if (pathRules) {
      return { ...out, response: { ...out.response, [CLAVE_TOOL_RESULT]: `${out.response[CLAVE_TOOL_RESULT]}\n\n${pathRules}` } };
    }
  }
  return out;
}

function recorte(s: string): string {
  const una = s.replace(/\s+/g, " ").trim();
  return una.length > 40 ? `${una.slice(0, 40)}…` : una;
}

async function loadArtifactSource(deps: AgentDeps, raw: unknown): Promise<ToolOutcome | null> {
  if (typeof raw !== "string") return null;
  const path = resolverRuta(raw);
  if (!path.startsWith(ARTIFACT_WORKSPACE)) return null;
  try {
    if (raw.startsWith(ARTIFACT_WORKSPACE)) parseArtifactPath(raw);
    if (!deps.artifacts) return { response: respuesta(fallo("Deliverable sources are unavailable in this session.")) };
    await deps.artifacts.read(path);
    return null;
  } catch (error) { return { response: respuesta(fallo(error instanceof Error ? error.message : "deliverable access failed")) }; }
}

/** What the owner wrote before this turn, read once: a phone given three messages ago was given. */
const ownerWordsRead = new WeakMap<AgentSession, Promise<readonly string[]>>();
function ownerWordsOf(session: AgentSession): Promise<readonly string[]> {
  let words = ownerWordsRead.get(session);
  if (!words) ownerWordsRead.set(session, (words = session.earlierOwnerWords?.().catch(() => []) ?? Promise.resolve([])));
  return words;
}

async function aplicarPlan(
  session: AgentSession,
  deps: AgentDeps,
  data: ProjectData,
  v: Virtuales,
  plan: PlanDeEdit,
  herramienta: "Edit" | "MultiEdit" | "Write" | "bash",
  /** Sobre qué fichero y qué cambio. La tarjeta lo pone detrás de su etiqueta
   *  localizada («Editando la página»), así que no repite la herramienta; la
   *  versión sí la nombra, porque en el panel de Versiones no hay nada delante. */
  detalle: string,
  nota?: string,
  /** The (old, new) pair of each Edit of the call — one for Edit, one per edit for MultiEdit — for the diagnostics. */
  edits?: readonly { old_string: string; new_string: string }[],
): Promise<ToolOutcome> {
  if (!plan.ok) return { response: respuesta(plan.resultado) };
  if (plan.ruta.startsWith(ARTIFACT_WORKSPACE)) {
    if (!deps.artifacts) return { response: respuesta(fallo("Deliverable sources are unavailable in this session.")) };
    const before = v.artifacts.get(plan.ruta) ?? null;
    try {
      const changed = before !== plan.contenido;
      // Each save of a piece's file is a new revision, and render_deliverable seals one by its number: the save says
      // which (the 23/10 trial guessed 1 and 0 for a piece at 6).
      const saved = changed ? await deps.artifacts.write(plan.ruta, plan.contenido, before) : null;
      leidosDe(session).set(plan.ruta, { instantanea: plan.contenido, offset: undefined, limit: undefined });
      // A slide answers at once with what is outside the slide format, as a compiler does after a save.
      const slide = changed ? /\/slides\/([A-Za-z0-9_-]{1,64})\.html$/.exec(plan.ruta)?.[1] : undefined;
      const diagnosticos: Diagnostico[] = slide ? checkSlideSource(slide, plan.contenido).diagnostics.map((d) => ({ ruta: plan.ruta, linea: d.line, columna: d.column, gravedad: d.severity, mensaje: d.message, fuente: "slides" }))
        // And a piece's manifest (deck.json, dashboard.json, motion.json, audio.json), the same way.
        : changed ? checkManifestSource(plan.ruta, plan.contenido).map((d) => ({ ruta: plan.ruta, linea: d.line, columna: d.column, gravedad: "Error" as const, mensaje: d.message, fuente: "artifacts" })) : [];
      return { response: { ok: true, cambio: changed ? "cambio" : "sin_cambio", tool_result: plan.respuesta({ guardadoIgual: true }) + (saved ? ` The piece is now at revision ${saved.revision}.` : "") }, action: { tool: herramienta, ok: true, summary: detalle }, ...(changed ? { mutoDurable: true } : {}), ...conDiagnosticos(diagnosticos) };
    } catch (error) { return { response: respuesta(fallo(error instanceof Error ? error.message : "deliverable save failed")) }; }
  }
  if (isLegacyMemoryPath(plan.ruta)) return { response: respuesta(fallo(MEMORIA_MUDADA)) };
  if (isUnderSkillsDir(plan.ruta)) return await guardarSkill(session, deps, v.skills, plan, herramienta, detalle);
  if (isUnderAgentsDir(plan.ruta)) return await guardarAgent(session, deps, v.agents, plan, herramienta, detalle);
  if (plan.ruta === MCP_CONFIG_PATH && deps.mcpConfigStore) return await guardarMcpConfig(session, deps, plan, herramienta, detalle);
  if (memoryLayerOf(plan.ruta) !== null) {
    return await guardarMemoria(session, deps, v.memoria, plan, herramienta, detalle);
  }
  if (isFolderPath(plan.ruta)) {
    // UNA APP: la carpeta de antes de la primera escritura del turno, con su lock.
    if (session.app) session.carpetaAlEmpezar ??= withEsmLock(v.folder, v.esmLock);
    const guardado = await guardarEnLaCarpeta(session, deps, v.folder, plan, herramienta, detalle, sinOpIds(data.html ?? ""));
    // CARRIL 3 AUTO-SYNC (Bloque 2, spec 2026-12-11): when OPENLEN_MULTI_LANG=1, detect external
    // web bundler configs (vite.config.*, svelte/vue/astro/solid), /dist/index.html, or standalone
    // code-project manifests and activate/update `data.build` (mutually exclusive with `data.app`).
    let switchedToBuild = false;
    if (guardado.response.ok === true && multiLangEnabled()) {
      const nextFolder = new Map(v.folder);
      nextFolder.set(plan.ruta, plan.contenido);
      const buildTransition = decideBuildShapeTransition({ data, folder: nextFolder });
      if (buildTransition.kind === "activate-build") {
        const nextBuild = buildTransition.nextBuild;
        await deps.saveProjectData(session.projectId, session.userId, (actual) => {
          if (buildTransition.clearApp) {
            const { app: _removed, ...rest } = actual;
            void _removed;
            return { ...rest, build: nextBuild };
          }
          return { ...actual, build: nextBuild };
        });
        session.build = nextBuild;
        if (buildTransition.clearApp) session.app = null;
        switchedToBuild = true;
      } else if (buildTransition.kind === "update-build") {
        const nextBuild = buildTransition.nextBuild;
        await deps.saveProjectData(session.projectId, session.userId, (actual) => ({ ...actual, build: nextBuild }));
        session.build = nextBuild;
        switchedToBuild = true;
      }
    }
    // Lo que no compila, una vez por herramienta: la terminal lo pide ella
    // misma al acabar el comando entero (`terminal/herramienta.ts`).
    if (herramienta === "bash") return guardado;
    // NPM ABIERTO: lo que importa y nadie sirve se instala ANTES de compilar (only for Carril 2 React apps).
    const isReactApp = Boolean(session.app) && !switchedToBuild;
    const npm = isReactApp && guardado.appCambiada ? await installPackagesAfterSave(session, deps, (d) => etiquetaDeVersion(session, "npm", d)) : { notes: [] as Diagnostico[] };
    const diagnosticos = [
      ...npm.notes,
      ...(isReactApp && guardado.appCambiada ? await diagnosticosDeLaAppTrasEscribir(session, deps, [plan.ruta]) : []),
      ...(await diagnosticosDeFuncionesTrasEscribir(session, deps, [plan.ruta])),
    ];
    return { ...guardado, ...conDiagnosticos(diagnosticos) };
  }
  // UNA APP NO TIENE PÁGINAS (F3): una pantalla nueva es un componente y una
  // ruta de hash. Un /<slug>/index.html sería una página estática FUERA de la
  // app, publicada en /<slug>/ y tapando cualquier ruta de ese nombre.
  if (session.app && plan.crea && plan.ruta !== "/index.html") {
    return {
      response: respuesta(
        fallo(
          `${plan.ruta}: this project is an app, and an app has no pages: a new screen is a component in /src and a <Route> in ${appFileNames(session.app).rutas}, reached at #/its-name.`,
        ),
      ),
    };
  }
  // UNIFIED PROJECT AUTO-SYNC (Bloque 1, spec local 2026-12-11-proyecto-unificado-design, §6.1):
  // when OPENLEN_UNIFIED_PROJECT=1 and `/index.html` is saved, `data.app` follows the files:
  //   - blank project + `/src/...` shell → activates `data.app` immediately;
  //   - existing HTML project + `/src/...` shell → compiler gate first (installs packages, checks `/src` + shell;
  //     rejects without touching the existing HTML if `/src` doesn't compile; snapshots old pages and drops `data.pages`);
  //   - existing React app + plain HTML with no `/src` sources left → returns cleanly to HTML mode.
  const unified = unifiedProjectEnabled();
  const shapeTransition =
    unified && plan.ruta === "/index.html"
      ? decideAppShapeTransition({ data, newHtml: plan.contenido, folder: v.folder, multiLang: multiLangEnabled() })
      : null;
  let npmNotesOnActivate: Diagnostico[] = [];
  if (shapeTransition?.kind === "activate-from-html") {
    const prevApp = session.app;
    session.app = shapeTransition.nextApp;
    session.carpetaAlEmpezar ??= withEsmLock(v.folder, v.esmLock);
    const npm = await installPackagesAfterSave(session, deps, (d) => etiquetaDeVersion(session, "npm", d));
    npmNotesOnActivate = npm.notes;
    const filesForCheck = deps.projectFiles
      ? await deps.projectFiles(session.projectId).catch(() => Object.fromEntries(withEsmLock(v.folder, v.esmLock)))
      : Object.fromEntries(withEsmLock(v.folder, v.esmLock));
    const problemas = [
      ...erroresDeLaApp(shapeTransition.nextApp, filesForCheck).map(textoDeDiagnostico),
      ...problemasDelCascaron(shapeTransition.nextApp, plan.contenido, filesForCheck).map((d) => `${d.ruta} — ${d.mensaje}`),
    ];
    if (problemas.length > 0) {
      session.app = prevApp;
      return {
        response: respuesta(
          fallo(
            `Cannot switch /index.html to the /src app yet: the app in /src doesn't compile with this shell, and overwriting now would leave the user with a blank app instead of their existing page. Fix /src first and then write /index.html:\n${problemas.join("\n")}`,
          ),
        ),
      };
    }
    const snapLabel = `${herramienta} ${detalle}: before switching to /src app`;
    for (const slug of shapeTransition.previousPages) {
      const pageHtml = data.pages?.[slug]?.html;
      if (typeof pageHtml === "string") {
        await deps.snapshotVersion({ projectId: session.projectId, html: pageHtml, label: snapLabel, source: "chat", page: slug }).catch(() => null);
      }
    }
  }

  const etiqueta = `${herramienta} ${detalle}`;
  // El sitio de ANTES de la primera escritura del turno: lo que ya decía en
  // cualquier página es de su usuario, y los avisos de procedencia lo cuentan.
  session.sitioAlEmpezar ??= textoDelSitio(data, v);
  const guardado = await guardarFichero(session, deps, data, plan.ruta, plan.contenido, { crea: plan.crea, etiqueta });
  if (!guardado.ok) {
    if (shapeTransition?.kind === "activate-from-html") session.app = null;
    return { response: respuesta(fallo(guardado.error)), ...(guardado.ownerReason ? { ownerReason: guardado.ownerReason } : {}) };
  }

  let appShapeChanged = false;
  if (shapeTransition && shapeTransition.kind !== "keep") {
    if (shapeTransition.kind === "activate-blank") {
      const nextApp = shapeTransition.nextApp;
      await deps.saveProjectData(session.projectId, session.userId, (actual) => ({ ...actual, app: nextApp }));
      session.app = nextApp;
      session.page = null;
      session.carpetaAlEmpezar ??= withEsmLock(v.folder, v.esmLock);
      const npm = await installPackagesAfterSave(session, deps, (d) => etiquetaDeVersion(session, "npm", d));
      npmNotesOnActivate = npm.notes;
      appShapeChanged = true;
    } else if (shapeTransition.kind === "activate-from-html") {
      const nextApp = shapeTransition.nextApp;
      await deps.saveProjectData(session.projectId, session.userId, (actual) => {
        const { pages: _removed, ...rest } = actual;
        void _removed;
        return { ...rest, app: nextApp };
      });
      session.app = nextApp;
      session.page = null;
      appShapeChanged = true;
    } else if (shapeTransition.kind === "update-entry") {
      const nextApp = shapeTransition.nextApp;
      await deps.saveProjectData(session.projectId, session.userId, (actual) => (actual.app ? { ...actual, app: nextApp } : actual));
      session.app = nextApp;
      appShapeChanged = true;
    } else if (shapeTransition.kind === "deactivate-to-html") {
      await deps.saveProjectData(session.projectId, session.userId, (actual) => {
        const { app: _removed, ...rest } = actual;
        void _removed;
        return rest;
      });
      session.app = null;
      appShapeChanged = true;
    }
  } else {
    // EN UNA APP, LA ENTRADA LA DICE EL CASCARÓN, como en Vite (Jesús, 10/10):
    // renombrar main.jsx a main.tsx y cambiar su src dejaba la entrada guardada
    // en main.jsx y la app sin arrancar. Si el cascarón carga otro módulo de
    // /src, ésa es la entrada desde ahora: en la base —el lienzo la relee al
    // subir el documento nuevo— y en el resto del turno. Si el fichero aún no
    // existe, el diagnóstico del cascarón lo dice, como el error de Vite.
    const entradaDelCascaron = session.app && plan.ruta === "/index.html" ? shellEntry(guardado.html) : null;
    if (session.app && entradaDelCascaron && entradaDelCascaron !== session.app.entrada) {
      const entrada = entradaDelCascaron;
      await deps.saveProjectData(session.projectId, session.userId, (actual) => (actual.app ? { ...actual, app: { ...actual.app, entrada } } : actual));
      session.app = { ...session.app, entrada };
    }
  }

  // Lo que Len recuerda como leído es lo que SE GUARDÓ, como Claude Code tras su
  // propia escritura: así su siguiente edición no se cree pisada por otro.
  leidosDe(session).set(plan.ruta, {
    instantanea: normalizarFinales(sinOpIds(guardado.html)),
    offset: undefined,
    limit: undefined,
  });
  session.escritos = [plan.ruta, ...(session.escritos ?? []).filter((r) => r !== plan.ruta)];
  const alEmpezar = (session.alEmpezar ??= new Map());
  if (!alEmpezar.has(plan.ruta) && guardado.previo !== null) alEmpezar.set(plan.ruta, sinOpIds(guardado.previo));

  const texto = plan.respuesta({ guardadoIgual: guardado.html === plan.contenido }) + addedOnSaveNote(plan.contenido, guardado.html) + (nota ? `\n\n${nota}` : "");
  return {
    response: respuesta({ ok: true, texto }, { cambio: guardado.cambio }),
    action: { tool: herramienta, ok: true, summary: detalle, cambio: guardado.cambio },
    updatedHtml: guardado.html,
    page: guardado.page,
    ...(appShapeChanged ? { appCambiada: true as const } : {}),
    // Cómo estaba antes: la línea base de lo que el navegador mida (T9).
    htmlPrevio: guardado.previo === null ? null : sinOpIds(guardado.previo),
    // Lo que esta escritura dejó mal, anclado a línea: vuelve al modelo en el
    // `<new-diagnostics>` hermano, como en Claude Code (T9).
    ...conDiagnosticos([
      ...npmNotesOnActivate,
      ...diagnosticosDeLaEscritura({
        ruta: plan.ruta,
        antes: guardado.previo === null ? null : sinOpIds(guardado.previo),
        despues: sinOpIds(guardado.html),
        fuentes: [session.userPrompt, session.brief, session.userBrief, alEmpezar.get(plan.ruta), session.sitioAlEmpezar, ...(session.answeredThisTurn ?? []), ...(await ownerWordsOf(session))],
        ...(edits ? { edits } : {}),
        referenciasRotas: guardado.referenciasRotas,
        ...(session.app ? { enUnaApp: true } : {}),
      }),
      // En una app, el cascarón tiene que seguir arrancándola (y lo que no
      // compila, como tras cualquier escritura de la app). La terminal lo pide
      // al acabar el comando.
      ...(session.app && herramienta !== "bash" ? await diagnosticosDeLaAppTrasEscribir(session, deps, [plan.ruta]) : []),
    ]),
    ...(guardado.versionPrevia ? { versionPrevia: guardado.versionPrevia } : {}),
  };
}

/** La etiqueta de una versión: la de Len lleva la herramienta; la del dueño,
 *  desde dónde (su terminal o el editor de la lente «Código»), como las páginas
 *  (`guardarFichero`). */
function etiquetaDeVersion(session: AgentSession, herramienta: string, detalle: string): { label: string; source: "chat" | "manual" } {
  if (session.autor !== "usuario") return { label: `${herramienta} ${detalle}`, source: "chat" };
  return { label: `${userEditLabels(session.desde).name}: ${detalle}`, source: "manual" };
}

/**
 * GUARDAR UN FICHERO DE LA CARPETA (pieza 9 de Len 2.5): `js/`, `css/`,
 * `data/`, `sw.js`, `/tests/`, `/supabase/`… No son páginas: no pasan por
 * la puerta de la página; se guardan tal cual en `projectFiles` con sus topes
 * (`folderSaveProblem`), y el «antes» queda archivado para deshacer.
 *
 * ⚰️ Aquí el dueño (su terminal, el editor de la lente «Código») no podía
 * escribir JavaScript a mano: sólo copiar uno guardado (`newCodeInFolderFile`,
 * la #17 de plans/len-agente-2026). Se retiró el 2026-10-07, con las apps web
 * (docs/superpowers/specs/2026-10-07-apps-design.md, D1): en una app casi todo
 * es código, y con la regla la lente «Código» quedaba de sólo lectura. Lo que
 * acota el daño es lo que ya lo acotaba para Len: el origen `.app`, aparte de
 * openlen.com, y `report-abuse` — como en cualquier hosting de código.
 */
async function guardarEnLaCarpeta(
  session: AgentSession,
  deps: AgentDeps,
  folder: ReadonlyMap<string, string>,
  plan: Extract<PlanDeEdit, { ok: true }>,
  herramienta: "Edit" | "MultiEdit" | "Write" | "bash",
  detalle: string,
  /** El /index.html de ahora: en una app, el cascarón que la arranca. */
  cascaron: string,
): Promise<ToolOutcome> {
  if (!deps.saveProjectFile) return { response: respuesta(fallo(`${plan.ruta}: this project cannot save files here.`)) };
  // El proyecto entero cuenta contra su «disco» (spec local 2026-10-28): páginas, carpeta e historial de git.
  const usage = deps.projectUsageBytes ? await deps.projectUsageBytes(session.projectId).catch(() => undefined) : undefined;
  const motivo = folderSaveProblem(plan.ruta, plan.contenido, folder, usage);
  // ENOSPC y «File too large» van tal cual, como los da un disco.
  if (motivo) return { response: respuesta(fallo(/^(Cannot|ENOSPC|File too large)/.test(motivo) ? motivo : `Cannot save ${plan.ruta}: ${motivo}`)) };
  const previo = folder.get(plan.ruta) ?? null;
  // UNA APP: la carpeta de antes de la primera escritura del turno.
  if (session.app) session.carpetaAlEmpezar ??= new Map(folder);
  const { versionPrevia } = await deps.saveProjectFile(session.projectId, plan.ruta, plan.contenido, {
    before: previo,
    ...etiquetaDeVersion(session, herramienta, detalle),
  });
  leidosDe(session).set(plan.ruta, { instantanea: normalizarFinales(plan.contenido), offset: undefined, limit: undefined });
  session.escritos = [plan.ruta, ...(session.escritos ?? []).filter((x) => x !== plan.ruta)];
  const cambio = previo === plan.contenido ? "sin_cambio" : "cambio";
  return {
    response: respuesta({ ok: true, texto: plan.respuesta({ guardadoIgual: true }) }, { cambio }),
    action: { tool: herramienta, ok: true, summary: detalle, cambio },
    // Cambiar un fichero de la carpeta ES cambiar el sitio, aunque no llegue
    // documento nuevo: sin `mutoDurable` el turno se cerraba como «No cambió
    // nada de la página» y sin Deshacer.
    ...(cambio === "cambio" ? { ficherosTocados: [{ ruta: plan.ruta, versionPrevia }], mutoDurable: true } : {}),
    // UNA APP: lo que se ve cambió aunque el cascarón no (F3).
    ...(cambio === "cambio" && session.app && isCompileInputPath(plan.ruta) ? { appCambiada: true as const } : {}),
  };
}

/**
 * Lo que no compila de la app tras una herramienta, con la carpeta YA guardada
 * (`lib/agent/compila-la-app.ts`). Lo llaman Edit y Write al acabar, y la
 * terminal una vez por comando —no por fichero—. Fail-soft: si la carpeta no
 * se puede leer, no se dice nada (el lienzo y los ojos lo verán igual).
 *
 * Y lanza los tipos y el lint SIN esperarlos (`lib/agent/types-and-lint.ts`,
 * como el LSP de Claude Code): llegan antes de alguna llamada siguiente.
 *
 * @param written lo que escribió ESTA herramienta.
 */
/**
 * LAS EDGE FUNCTIONS (spec local 2026-10-11): tras una herramienta que tocó
 * /supabase/functions/** o config.toml, lo que no compila. En páginas y apps.
 * Fail-soft: si no se puede, nada (el `curl` y los ojos lo verán igual).
 */
export async function diagnosticosDeFuncionesTrasEscribir(session: AgentSession, deps: AgentDeps, written: readonly string[]): Promise<Diagnostico[]> {
  const out: Diagnostico[] = [];
  if (deps.functionsAfterWrite && written.some(isFunctionsInputPath)) {
    try {
      out.push(...(await deps.functionsAfterWrite(session.projectId, written)));
    } catch {
      // fail-soft
    }
  }
  // Project email (spec local 2026-10-22-email-integration, 6.4): a sign-in template that would leave people out.
  if (deps.authTemplatesAfterWrite && written.some((p) => /^\/supabase\/(config\.toml|templates\/)/.test(p))) {
    try {
      out.push(...(await deps.authTemplatesAfterWrite(session.projectId, written)));
    } catch {
      // fail-soft
    }
  }
  return out;
}

export async function diagnosticosDeLaAppTrasEscribir(
  session: AgentSession,
  deps: AgentDeps,
  written: readonly string[] = [],
): Promise<Diagnostico[]> {
  if (!session.app) return [];
  try {
    const row = await deps.loadProject(session.projectId, session.userId);
    if (!row) return [];
    const v = await virtualesDe(session, deps, row.userBrief);
    const ahora = withEsmLock(v.folder, v.esmLock);
    const deCompilacion = diagnosticosDeLaApp({
      app: session.app,
      ahora,
      alEmpezar: session.carpetaAlEmpezar ?? null,
      escritos: session.escritos ?? [],
      cascaron: sinOpIds(row.data.html ?? ""),
    });
    const compileErrors = deCompilacion.filter((d) => d.codigo === "compila").length;
    typesAndLintAfterWrite({ session, deps, now: ahora, written, compileErrors });
    return deCompilacion;
  } catch {
    return [];
  }
}

/**
 * GUARDAR UN FICHERO DE MEMORIA (plans/len-md), como Claude Code su CLAUDE.md:
 * se SUSTITUYE entero —Len corrige y borra lo viejo, ya no sólo añade—. Lo que
 * se queda de antes: el tope, sin credenciales, y el índice no se escribe (lo
 * genera el servidor de las notas). Lo personal es de quien habla (`personOf`).
 * Sin historial propio: la tarjeta del chat dice qué se tocó (`summary`).
 */
async function guardarMemoria(
  session: AgentSession,
  deps: AgentDeps,
  memoria: ReadonlyMap<string, string>,
  plan: Extract<PlanDeEdit, { ok: true }>,
  herramienta: "Edit" | "MultiEdit" | "Write" | "bash",
  detalle: string,
): Promise<ToolOutcome> {
  const layer = memoryLayerOf(plan.ruta)!;
  const before = memoria.get(plan.ruta) ?? null;
  /** What Read gives back from now on. A note is kept as its fields, so it comes back re-serialized — whitespace
   *  Len wrote otherwise included (74 of 84 note Writes in battery 1 of Len 3.1, 16/11). Keeping what he SENT made
   *  his own note look «changed since read» to the same turn and «not read» to the next (F3). */
  let saved = plan.contenido;
  if (layer === "index") {
    return { response: respuesta(fallo(`${MEMORY_INDEX} is generated from the notes. Write or edit /.len/memory/<name>.md instead.`)) };
  }
  if (layer === "note") {
    const parsed = parseNote(plan.contenido, noteNameOf(plan.ruta)!);
    if (!parsed.ok) return { response: respuesta(fallo(parsed.error)) };
    const vivas = [...memoria.keys()].filter((r) => memoryLayerOf(r) === "note").length;
    if (before === null && vivas >= MAX_NOTES_PER_PROJECT) {
      return {
        response: respuesta(fallo(`This project already has ${MAX_NOTES_PER_PROJECT} notes. Update or remove one that is stale before adding another.`)),
      };
    }
    if (!deps.memoryNotes) return { response: respuesta(fallo("Memory notes are not available right now.")) };
    await deps.memoryNotes.upsert(virtualProjectOf(session), parsed.note, personOf(session));
    saved = serializeNote(parsed.note);
  } else {
    if (layer === "assistant" && (!session.assistant || !deps.assistantMemory)) {
      return { response: respuesta(fallo(`${rutaRelativa(plan.ruta)} is the person's own assistant's memory: only that assistant writes it.`)) };
    }
    if (layer === "assistant_customers" && (!session.assistant?.withAgentFile || !deps.assistantCustomers)) {
      return { response: respuesta(fallo(`${rutaRelativa(plan.ruta)} is what an agent's customers may be told: only that agent writes it.`)) };
    }
    const max = layer === "personal" || layer === "assistant" || layer === "assistant_customers" ? AGENT_MEMORY_MAX : USER_BRIEF_MAX;
    if (plan.contenido.length > max) {
      return { response: respuesta(fallo(`${rutaRelativa(plan.ruta)} is longer than ${max} characters. Keep it to what must apply every time.`)) };
    }
    const secret = findSecret(plan.contenido);
    if (secret) {
      return { response: respuesta(fallo(`${rutaRelativa(plan.ruta)} seems to contain a ${secret}. Never save credentials in memory.`)) };
    }
    const ok =
      layer === "assistant"
        ? await deps.assistantMemory!.save(session.assistant!.id, plan.contenido)
        : layer === "assistant_customers"
          ? await deps.assistantCustomers!.save(session.assistant!.id, plan.contenido)
          : layer === "personal"
          ? await deps.setPersonalLenMd?.(personOf(session), plan.contenido)
          : await deps.setUserBrief(virtualProjectOf(session), session.userId, plan.contenido);
    if (!ok) return { response: respuesta(fallo(`${rutaRelativa(plan.ruta)} could not be saved.`)) };
  }
  leidosDe(session).set(plan.ruta, { instantanea: normalizarFinales(saved), offset: undefined, limit: undefined });
  session.escritos = [plan.ruta, ...(session.escritos ?? []).filter((x) => x !== plan.ruta)];
  const cambio = before !== null && normalizarFinales(before) === normalizarFinales(plan.contenido) ? "sin_cambio" : "cambio";
  return {
    // «Exactly what was saved» only when it is: Claude Code leaves out its note that the file needs no second read
    // when it stamped a memory file (`memdirStamped`), and so does a page that saving changed (`aplicarPlan`).
    response: respuesta({ ok: true, texto: plan.respuesta({ guardadoIgual: saved === plan.contenido }) }, { cambio }),
    action: { tool: herramienta, ok: true, summary: detalle, cambio },
    ...(cambio === "cambio" ? { mutoDurable: true } : {}),
  };
}

export { MAX_SKILLS_PER_SCOPE };

const PERSONAL_SKILLS_FROM_THE_CARD =
  "The person's own skills (~/.len/skills/) are saved only from a review card: call propose_skills with the whole SKILL.md, or, to change one of theirs, read it and send your edits. Writing the file does not save it. To rename one, propose it under the new name and remove the old one only after they save it. The project's skills (/.len/skills/) are still written with Write.";

const RENAME_A_PERSONAL_SKILL =
  "this command also writes one of the person's skills, which only the review card saves: to rename one, propose it under the new name with propose_skills and remove the old one only after they save it.";

/** To an external agent through OpenLen's MCP server: it has no card to send them to. */
const PERSONAL_SKILLS_NOT_FROM_OUTSIDE =
  "The person's own skills (~/.len/skills/) are saved and removed only inside OpenLen, from Len's review card or by the person themselves; an external agent can't change them. The project's skills (/.len/skills/) can be written.";

/** Who may write the person's own skills as files: only the person (their Code lens, their terminal); Len and anything
 *  acting for him propose them on the card (spec local 2026-11-19-agentes-para-todos, §6.6). An external agent through
 *  OpenLen's MCP server writes as the person (`desde: "mcp"`) but isn't them. */
function mayWritePersonalSkills(session: AgentSession): boolean {
  return session.autor === "usuario" && session.desde !== "mcp";
}

function personalSkillsRefusal(session: AgentSession): string {
  return session.desde === "mcp" ? PERSONAL_SKILLS_NOT_FROM_OUTSIDE : PERSONAL_SKILLS_FROM_THE_CARD;
}

/**
 * A USER SKILL IS SAVED (spec local 2026-10-26-len-skills, §4.2): only a SKILL.md that parses, never
 * with the name of one of OpenLen's (reserved, as Claude Code refuses a skill with a reserved name),
 * in the project's store or in the speaker's.
 */
async function guardarSkill(
  session: AgentSession,
  deps: AgentDeps,
  skills: ReadonlyMap<string, string>,
  plan: Extract<PlanDeEdit, { ok: true }>,
  herramienta: "Edit" | "MultiEdit" | "Write" | "bash",
  detalle: string,
): Promise<ToolOutcome> {
  const at = skillPathOf(plan.ruta);
  if (!at) return { response: respuesta(fallo(ONLY_SKILL_MD)) };
  // THE PERSON'S OWN SKILLS ARE SAVED FROM A CARD (spec local 2026-11-19-agentes-para-todos, §6.6), as in Claude Code:
  // its skill files on disk are a read-only cache and `propose_skills` is the way. Their own edit (the Code lens, their
  // terminal) still saves; removing one stays Len's (`rm`), as OpenLen has no list of skills for them to delete from yet.
  if (at.scope === "personal" && !mayWritePersonalSkills(session)) return { response: respuesta(fallo(personalSkillsRefusal(session))) };
  if (bundledSkillNames().has(at.name)) {
    return { response: respuesta(fallo(`"${at.name}" is reserved: it is one of OpenLen's own skills. Give yours another name.`)) };
  }
  const parsed = parseSkillFile(plan.contenido, at.name);
  if (!parsed.ok) return { response: respuesta(fallo(parsed.error)) };
  const before = skills.get(plan.ruta) ?? null;
  const inScope = [...skills.keys()].filter((r) => skillPathOf(r)?.scope === at.scope).length;
  if (before === null && inScope >= MAX_SKILLS_PER_SCOPE) {
    return { response: respuesta(fallo(`There are already ${MAX_SKILLS_PER_SCOPE} skills here. Update or remove one before adding another.`)) };
  }
  if (!deps.skillStore) return { response: respuesta(fallo("Skills can't be saved right now.")) };
  const owner = at.scope === "project" ? virtualProjectOf(session) : personOf(session);
  await deps.skillStore.upsert(at.scope, owner, at.name, plan.contenido, personOf(session));
  leidosDe(session).set(plan.ruta, { instantanea: normalizarFinales(plan.contenido), offset: undefined, limit: undefined });
  session.escritos = [plan.ruta, ...(session.escritos ?? []).filter((x) => x !== plan.ruta)];
  const cambio = before !== null && normalizarFinales(before) === normalizarFinales(plan.contenido) ? "sin_cambio" : "cambio";
  return {
    response: respuesta({ ok: true, texto: plan.respuesta({ guardadoIgual: true }) }, { cambio }),
    action: { tool: herramienta, ok: true, summary: detalle, cambio },
    ...(cambio === "cambio" ? { mutoDurable: true } : {}),
  };
}

/**
 * ~/.len/mcp.json IS SAVED (spec local 2026-11-06-conectores-mcp, §5.1, §5.3): validated as DeepSeek validates a settings
 * write, as the speaker's, and every server whose url or headers are new waits for the person's tap on a card OpenLen
 * draws. Len reads which ones wait; nothing connects from here.
 */
async function guardarMcpConfig(
  session: AgentSession,
  deps: AgentDeps,
  plan: Extract<PlanDeEdit, { ok: true }>,
  herramienta: "Edit" | "MultiEdit" | "Write" | "bash",
  detalle: string,
): Promise<ToolOutcome> {
  const saved = await deps.mcpConfigStore!.save(personOf(session), plan.contenido);
  if (!saved.ok) return { response: respuesta(fallo(saved.error)) };
  leidosDe(session).set(plan.ruta, { instantanea: normalizarFinales(plan.contenido), offset: undefined, limit: undefined });
  session.escritos = [plan.ruta, ...(session.escritos ?? []).filter((x) => x !== plan.ruta)];
  const cambio = normalizarFinales(saved.before) === normalizarFinales(plan.contenido) ? "sin_cambio" : "cambio";
  // Switched off (OPENLEN_MCP=0): the file is saved and read, never used — no card, so no tap can connect anything.
  const on = connectorsEnabled();
  const note = on ? saved.note : "MCP connectors are switched off on this server right now: the file is saved and nothing connects.";
  const texto = plan.respuesta({ guardadoIgual: true }) + (note ? ` ${note}` : "");
  return {
    response: respuesta({ ok: true, texto }, { cambio }),
    action: { tool: herramienta, ok: true, summary: detalle, cambio },
    ...(cambio === "cambio" ? { mutoDurable: true } : {}),
    ...(on && saved.pending[0] ? { mcpApproval: saved.pending[0] } : {}),
  };
}

/** Subagent types per scope, as many as skills. */
export const MAX_AGENTS_PER_SCOPE = 100;

/**
 * A SUBAGENT TYPE IS SAVED (spec local 2026-11-01-subagentes-de-len, §6), like a user skill: only a `<name>.md` that
 * parses, never with a built-in type's name, in the project's store or the speaker's. When a type of the same name
 * covers it (or it covers one), the answer says which wins: nothing is dropped by the order in silence.
 */
async function guardarAgent(
  session: AgentSession,
  deps: AgentDeps,
  agents: ReadonlyMap<string, string>,
  plan: Extract<PlanDeEdit, { ok: true }>,
  herramienta: "Edit" | "MultiEdit" | "Write" | "bash",
  detalle: string,
): Promise<ToolOutcome> {
  // A built-in's name first: `Explore` is not a kebab-case name, and saying so would hide the real reason.
  const bare = /\/([^/]+)\.md$/.exec(plan.ruta)?.[1];
  if (bare !== undefined && BUILT_IN_AGENT_TYPES.has(bare)) {
    return { response: respuesta(fallo(`"${bare}" is one of the built-in subagent types. Give yours another name.`)) };
  }
  if (bare !== undefined && OPENLEN_AGENT_TYPES.has(bare)) {
    return { response: respuesta(fallo(`"${bare}" is one of OpenLen's subagent types. Give yours another name.`)) };
  }
  const at = agentPathOf(plan.ruta);
  if (!at) return { response: respuesta(fallo(ONLY_AGENT_MD)) };
  const parsed = parseAgentFile(plan.contenido, at.name);
  if (!parsed.ok) return { response: respuesta(fallo(parsed.error)) };
  const before = agents.get(plan.ruta) ?? null;
  const inScope = [...agents.keys()].filter((r) => agentPathOf(r)?.scope === at.scope).length;
  if (before === null && inScope >= MAX_AGENTS_PER_SCOPE) {
    return { response: respuesta(fallo(`There are already ${MAX_AGENTS_PER_SCOPE} subagent types here. Update or remove one before adding another.`)) };
  }
  if (!deps.agentStore) return { response: respuesta(fallo("Subagent types can't be saved right now.")) };
  const owner = at.scope === "project" ? virtualProjectOf(session) : personOf(session);
  await deps.agentStore.upsert(at.scope, owner, at.name, plan.contenido, personOf(session));
  leidosDe(session).set(plan.ruta, { instantanea: normalizarFinales(plan.contenido), offset: undefined, limit: undefined });
  session.escritos = [plan.ruta, ...(session.escritos ?? []).filter((x) => x !== plan.ruta)];
  const cambio = before !== null && normalizarFinales(before) === normalizarFinales(plan.contenido) ? "sin_cambio" : "cambio";
  // Ours: which of two same-named types the speaker gets.
  const covered =
    at.scope === "project" && agents.has(agentPath("personal", at.name))
      ? ` Your own ~/.len/agents/${at.name}.md has the same name: it is the one you get.`
      : at.scope === "personal" && agents.has(agentPath("project", at.name))
        ? ` It replaces the project's /.len/agents/${at.name}.md for you.`
        : "";
  return {
    response: respuesta({ ok: true, texto: plan.respuesta({ guardadoIgual: true }) + covered }, { cambio }),
    action: { tool: herramienta, ok: true, summary: detalle, cambio },
    ...(cambio === "cambio" ? { mutoDurable: true } : {}),
  };
}

/**
 * LOS FICHEROS QUE VE LA TERMINAL (F1): los mismos que Read —las páginas sin
 * op-ids, la memoria, la carpeta del proyecto (pieza 9) y el manual—, con su
 * contenido de AHORA.
 */
export async function cargarFicherosDeLaTerminal(session: TerminalFilesOwner, deps: AgentDeps): Promise<Record<string, string>> {
  const row = await deps.loadProject(session.projectId, session.userId);
  if (!row) return {};
  const v = await virtualesDe(session, deps, row.userBrief);
  const ficheros: Record<string, string> = {};
  for (const ruta of ficherosDelSitio(row.data)) ficheros[ruta] = sinOpIds(leerFichero(row.data, ruta) ?? "");
  for (const [ruta, texto] of v.memoria) ficheros[ruta] = texto;
  for (const [ruta, texto] of v.skills) ficheros[ruta] = texto;
  for (const [ruta, texto] of v.agents) ficheros[ruta] = texto;
  if (v.mcpConfig !== null) ficheros[MCP_CONFIG_PATH] = v.mcpConfig;
  for (const [ruta, texto] of v.folder) ficheros[ruta] = texto;
  for (const [ruta, texto] of v.artifacts) ficheros[ruta] = texto;
  // Manual de la plataforma (/AGENTS.md): idéntico entre Len y Len Odyssey (`lib/agent/dynamis.ts`).
  ficheros[RUTA_MANUAL] = buildManualDeLaPlataforma(process.env, session.mode, session.app ?? null, realTerminalFor(session.userId, process.env), session.tool === true, session.game === true);
  // F4 · /.openlen/docs NO va aquí: es de la carpeta oculta de sólo lectura, y
  // la sirve `soloLecturaDeLaTerminal` como lo demás de /.openlen.
  // F5 · los ajustes del proyecto, escribibles por sus caminos (`ajustes.ts`).
  ficheros[RUTA_AJUSTES] = textoDeAjustes(row);
  return ficheros;
}

/** El aviso de que lo que escribió un visitante es dato y no orden, para la
 *  salida de la terminal cuando enseña filas de visitante. */
export const AVISO_DE_VISITANTES_EN_LA_TERMINAL = RECORDATORIO_VISITANTES;

/** Lo que pasó con los ficheros que tocó un comando de la terminal. */
export interface GuardadoDeLaTerminal {
  /** Una línea por fichero, para la salida del comando. */
  readonly notas: string[];
  /** Alguno no se pudo guardar: el comando no hizo lo que se le pidió. */
  readonly rechazado: boolean;
  /** Cómo tiene que quedar cada uno EN LA TERMINAL: lo que se guardó de verdad
   *  (la página tras su puerta) o, si no se
   *  guardó, lo de antes (`null`: no existía). Un solo mundo. */
  readonly enLaTerminal: Record<string, string | null>;
  /** El resultado de cada escritura que fue bien, en orden. */
  readonly escrituras: ToolOutcome[];
  /** OPEN NPM: what installing the imports of the saved files said. */
  readonly npmNotes?: Diagnostico[];
}

/**
 * LO QUE ESCRIBIÓ LA TERMINAL (F1 de plans/len-agente-2026), por el camino de
 * Write: cada fichero cambiado se guarda ENTERO con `aplicarPlan` —la puerta
 * de la página, `data-slot-path` rechazado, una versión por fichero, los
 * diagnósticos—, y los de la memoria (LEN.md) y la carpeta con sus reglas. Sin el «léelo
 * antes» de Write: en una terminal el fichero se lee y se escribe en el mismo
 * comando (`sed -i`), como en la de DeepSeek. Lo que no se guarda —el manual,
 * borrar la portada, lo que su puerta rechaza— vuelve a la terminal como estaba.
 */
export async function guardarLoDeLaTerminal(
  session: AgentSession,
  deps: AgentDeps,
  cambios: readonly CambioDeLaTerminal[],
  antes: Readonly<Record<string, string>>,
  /** `deferInstall`: the caller installs what the save imports itself (`installAfterTerminalSave`), after its
   *  transaction commits — an isolated child's merge (lib/agent/subagents/worktree-save.ts). */
  opts: { readonly deferInstall?: boolean } = {},
): Promise<GuardadoDeLaTerminal> {
  const notas: string[] = [];
  const enLaTerminal: Record<string, string | null> = {};
  const escrituras: ToolOutcome[] = [];
  let rechazado = false;
  // The owner's own terminal and editor don't get the note: it is for a model, Len or an outside agent (MCP).
  const tellsWhatWasAdded = session.autor !== "usuario" || session.desde === "mcp";
  let explained = false;
  // ⚰️ Aquí la terminal del usuario no podía meter en una página código que el
  // sitio no tenía (`codigoNuevo`). Retirado el 2026-10-07: ver el ⚰️ de
  // `guardarEnLaCarpeta`. Lo que escribe el dueño pasa por la misma puerta que
  // lo de Len, sin más.
  const deshacer = (ruta: string, motivo: string) => {
    rechazado = true;
    const previo = Object.hasOwn(antes, ruta) ? antes[ruta]! : null;
    enLaTerminal[ruta] = previo;
    notas.push(`${rutaRelativa(ruta)}: not saved — ${motivo} ${previo === null ? "It was removed." : "It is back as it was."}`);
  };
  // A read-only subagent: nothing a command changed in the project is saved; all of it goes back.
  if (session.readOnly) {
    for (const c of cambios) deshacer(c.ruta, READ_ONLY_REFUSAL);
    return { notas, rechazado, enLaTerminal, escrituras };
  }
  // A command that writes one of the person's skills (refused: the card's job) and removes one is a rename or a rewrite:
  // the removal is kept back too, or the skill would just be gone (final review I3).
  const writesPersonalSkill =
    !mayWritePersonalSkills(session) && cambios.some((c) => c.tipo !== "borrado" && skillPathOf(c.ruta)?.scope === "personal");
  // In unified mode, process `/index.html` AFTER `/src/*` additions/removals so a single bash command
  // that writes `/src/main.tsx` + `/index.html` (or removes `/src/*` + rewrites `/index.html`) sees
  // the final `/src` state when `decideAppShapeTransition` runs.
  const orderedCambios = unifiedProjectEnabled()
    ? [...cambios.filter((c) => c.ruta !== "/index.html"), ...cambios.filter((c) => c.ruta === "/index.html")]
    : cambios;
  for (const c of orderedCambios) {
    if (c.ruta.startsWith(ARTIFACT_WORKSPACE)) {
      if (!deps.artifacts) { deshacer(c.ruta, "Deliverable sources are unavailable in this session."); continue; }
      try {
        if (c.tipo === "borrado") await deps.artifacts.remove(c.ruta, antes[c.ruta] ?? null);
        else await deps.artifacts.write(c.ruta, c.contenido, antes[c.ruta] ?? null);
        enLaTerminal[c.ruta] = c.tipo === "borrado" ? null : c.contenido;
        escrituras.push({ response: { ok: true, cambio: "cambio" }, action: { tool: "bash", ok: true, summary: rutaRelativa(c.ruta), cambio: "cambio" }, mutoDurable: true });
        notas.push(`${rutaRelativa(c.ruta)}: ${c.tipo === "borrado" ? "removed" : "saved"}.`);
      } catch (error) { deshacer(c.ruta, error instanceof Error ? error.message : "deliverable save failed"); }
      continue;
    }
    if (c.tipo === "borrado") {
      // A SKILL (spec local 2026-10-26-len-skills): `rm` deletes it, like a memory note.
      const skillAt = skillPathOf(c.ruta);
      // An external agent (OpenLen's MCP server) neither writes nor removes them: one asked to clean up files would wipe
      // the person's skills.
      if (skillAt?.scope === "personal" && session.desde === "mcp") {
        deshacer(c.ruta, PERSONAL_SKILLS_NOT_FROM_OUTSIDE);
        continue;
      }
      if (skillAt?.scope === "personal" && writesPersonalSkill) {
        deshacer(c.ruta, RENAME_A_PERSONAL_SKILL);
        continue;
      }
      if (skillAt && deps.skillStore) {
        await deps.skillStore.remove(skillAt.scope, skillAt.scope === "project" ? virtualProjectOf(session) : personOf(session), skillAt.name);
        enLaTerminal[c.ruta] = null;
        notas.push(`${rutaRelativa(c.ruta)}: removed.`);
        escrituras.push({
          response: { ok: true, cambio: "cambio" },
          action: { tool: "bash", ok: true, summary: `rm ${rutaRelativa(c.ruta)}`, cambio: "cambio" },
          mutoDurable: true,
        });
        continue;
      }
      // A SUBAGENT TYPE (spec local 2026-11-01-subagentes-de-len, §6): `rm` deletes it, like a skill.
      const agentAt = agentPathOf(c.ruta);
      if (agentAt && deps.agentStore) {
        await deps.agentStore.remove(agentAt.scope, agentAt.scope === "project" ? virtualProjectOf(session) : personOf(session), agentAt.name);
        enLaTerminal[c.ruta] = null;
        notas.push(`${rutaRelativa(c.ruta)}: removed.`);
        escrituras.push({
          response: { ok: true, cambio: "cambio" },
          action: { tool: "bash", ok: true, summary: `rm ${rutaRelativa(c.ruta)}`, cambio: "cambio" },
          mutoDurable: true,
        });
        continue;
      }
      // ~/.len/mcp.json (spec local 2026-11-06-conectores-mcp): like ~/.len/LEN.md, `rm` empties it.
      if (c.ruta === MCP_CONFIG_PATH && deps.mcpConfigStore) {
        const saved = await deps.mcpConfigStore.save(personOf(session), EMPTY_MCP_CONFIG);
        if (!saved.ok) {
          deshacer(c.ruta, saved.error);
          continue;
        }
        enLaTerminal[c.ruta] = EMPTY_MCP_CONFIG;
        notas.push(`${rutaRelativa(c.ruta)}: emptied (it has no servers now).`);
        escrituras.push({
          response: { ok: true, cambio: "cambio" },
          action: { tool: "bash", ok: true, summary: `rm ${rutaRelativa(c.ruta)}`, cambio: "cambio" },
          mutoDurable: true,
        });
        continue;
      }
      // LA MEMORIA (plans/len-md): `rm` de una nota la borra, como en Claude
      // Code; ~/.len/LEN.md, /LEN.md y el índice no se borran (se vacían).
      const capa = memoryLayerOf(c.ruta);
      if (capa === "note" && deps.memoryNotes) {
        await deps.memoryNotes.remove(virtualProjectOf(session), noteNameOf(c.ruta)!);
        enLaTerminal[c.ruta] = null;
        notas.push(`${rutaRelativa(c.ruta)}: removed.`);
        escrituras.push({
          response: { ok: true, cambio: "cambio" },
          action: { tool: "bash", ok: true, summary: `rm ${rutaRelativa(c.ruta)}`, cambio: "cambio" },
          mutoDurable: true,
        });
        continue;
      }
      if (capa !== null) {
        // El motivo sale de la misma regla que usa git (`deletion-rule.ts`).
        deshacer(c.ruta, deletionRefusal(c.ruta) ?? SITE_FILE_REFUSAL);
        continue;
      }
      // LA CARPETA (pieza 9): un fichero de la carpeta se borra, como `rm` en
      // cualquier proyecto, con su contenido archivado para deshacer.
      if (isFolderPath(c.ruta) && deps.deleteProjectFile && Object.hasOwn(antes, c.ruta)) {
        const detalle = rutaRelativa(c.ruta);
        // UNA APP: la carpeta de antes de la primera escritura del turno, con
        // el lock del servidor (la terminal no lleva /.openlen): sin él, lo que
        // sirve esm.sh ya «no estaba instalado» al empezar, y romperlo no se vería.
        if (session.app && !session.carpetaAlEmpezar) {
          const lock = deps.projectFiles ? ((await deps.projectFiles(session.projectId).catch(() => ({}) as Record<string, string>))[ESM_LOCK_PATH] ?? null) : null;
          session.carpetaAlEmpezar = withEsmLock(new Map(Object.entries(antes).filter(([r]) => isFolderPath(r))), lock);
        }
        const { versionPrevia } = await deps.deleteProjectFile(session.projectId, c.ruta, {
          before: antes[c.ruta]!,
          ...etiquetaDeVersion(session, "bash", `rm ${detalle}`),
        });
        enLaTerminal[c.ruta] = null;
        notas.push(`${detalle}: removed.`);
        escrituras.push({
          response: { ok: true, cambio: "cambio" },
          action: { tool: "bash", ok: true, summary: `rm ${detalle}`, cambio: "cambio" },
          ficherosTocados: [{ ruta: c.ruta, versionPrevia }],
          mutoDurable: true,
          // Borrar un fichero de la app también cambia lo que se ve.
          ...(session.app && isCompileInputPath(c.ruta) ? { appCambiada: true as const } : {}),
        });
        continue;
      }
      // UNA PÁGINA que no es la portada se borra también, como `rm` en Claude
      // Code (el ensayo del 25/10: Len dejó una /borrame que no podía quitar).
      // Antes, a Versiones —fail-soft, como `convert_to_app`—; el Deshacer del
      // turno la devuelve entera, título incluido (sus fotos la tienen en el
      // «antes»). La publicada sigue igual hasta que se vuelva a publicar, como
      // cualquier otro cambio de Len.
      const slug = deletionRefusal(c.ruta) === null ? paginaDeRuta(c.ruta)?.page : null;
      if (slug) {
        const detalle = rutaRelativa(c.ruta);
        const html = (await deps.loadProject(session.projectId, session.userId))?.data.pages?.[slug]?.html;
        if (typeof html !== "string") {
          rechazado = true;
          enLaTerminal[c.ruta] = null;
          notas.push(`${detalle}: not saved — the page was no longer there.`);
          continue;
        }
        const etiqueta = etiquetaDeVersion(session, "bash", `rm ${detalle}`);
        const versionPrevia = await deps
          .snapshotVersion({ projectId: session.projectId, html, label: etiqueta.label, source: etiqueta.source, page: slug })
          .catch(() => null);
        await deps.saveProjectData(session.projectId, session.userId, (actual) => withoutPage(actual, slug) ?? actual);
        enLaTerminal[c.ruta] = null;
        notas.push(`${detalle}: removed.`);
        escrituras.push({
          response: { ok: true, cambio: "cambio" },
          action: { tool: "bash", ok: true, summary: `rm ${detalle}`, cambio: "cambio" },
          ficherosTocados: [{ ruta: c.ruta, versionPrevia }],
          mutoDurable: true,
        });
        continue;
      }
      deshacer(c.ruta, deletionRefusal(c.ruta) ?? SITE_FILE_REFUSAL);
      continue;
    }
    if (esDeLaPlataforma(c.ruta)) {
      deshacer(c.ruta, MANUAL_SOLO_LECTURA);
      continue;
    }
    if (c.ruta === RUTA_AJUSTES) {
      const g = await guardarAjustes(session, deps, c.contenido);
      if (!g.ok) {
        deshacer(c.ruta, g.motivo);
        continue;
      }
      if (g.incompleto) rechazado = true;
      escrituras.push(...g.escrituras);
      enLaTerminal[c.ruta] = g.texto;
      notas.push([`${rutaRelativa(c.ruta)}: saved.`, ...g.notas.map((n) => `  ${n}`)].join("\n"));
      continue;
    }
    // El proyecto de AHORA en cada fichero: el anterior del mismo comando ya cambió el sitio.
    const row = await deps.loadProject(session.projectId, session.userId);
    if (!row) {
      deshacer(c.ruta, "the project was not found.");
      continue;
    }
    const v = await virtualesDe(session, deps, row.userBrief);
    const plan: PlanDeEdit = {
      ok: true,
      ruta: c.ruta,
      contenido: c.contenido,
      crea: c.crea,
      respuesta: () => `Saved ${rutaRelativa(c.ruta)}.`,
    };
    const detalle = `${rutaRelativa(c.ruta)}${c.crea && paginaDeRuta(c.ruta) ? NEW_PAGE_MARK : ""}`;
    const o = await aplicarPlan(session, deps, row.data, v, plan, "bash", detalle);
    if (o.response.ok === false) {
      deshacer(c.ruta, `${String(o.response.error ?? "it was rejected").replace(/\.?$/, ".")}`);
      continue;
    }
    escrituras.push(o);
    if (o.updatedHtml !== undefined) {
      enLaTerminal[c.ruta] = sinOpIds(o.updatedHtml);
    } else {
      const ahora = await virtualesDe(session, deps, (await deps.loadProject(session.projectId, session.userId))?.userBrief ?? null);
      enLaTerminal[c.ruta] = ahora.memoria.get(c.ruta) ?? ahora.folder.get(c.ruta) ?? c.contenido;
    }
    const added = tellsWhatWasAdded && o.updatedHtml !== undefined ? addedOnSaveNote(c.contenido, o.updatedHtml, explained) : "";
    if (added) explained = true;
    notas.push(`${rutaRelativa(c.ruta)}: saved${c.crea && paginaDeRuta(c.ruta) ? " (new page)" : ""}.${added}`);
  }
  // NPM ABIERTO (spec 2026-10-13): una vez por comando, si se guardó algo que
  // entra a compilar la app. El /package.json nuevo vuelve a la terminal: el
  // comando siguiente no pisa lo que se acaba de instalar.
  const tocoLaApp = escrituras.some((o) => (o.ficherosTocados ?? []).some((f) => isCompileInputPath(f.ruta)));
  if (session.app && tocoLaApp && !opts.deferInstall) {
    const npm = await installAfterTerminalSave(session, deps);
    if (npm.packageJson !== null) enLaTerminal[PACKAGE_JSON_PATH] = npm.packageJson;
    return { notas, rechazado, enLaTerminal, escrituras, npmNotes: npm.notes };
  }
  return { notas, rechazado, enLaTerminal, escrituras };
}

/** NPM ABIERTO tras guardar lo de la terminal: lo que importa y nadie sirve se instala, con su versión. */
export function installAfterTerminalSave(session: AgentSession, deps: AgentDeps): ReturnType<typeof installPackagesAfterSave> {
  return installPackagesAfterSave(session, deps, (d) => etiquetaDeVersion(session, "npm", d));
}

function conDiagnosticos(ds: ToolOutcome["diagnosticos"]): Pick<ToolOutcome, "diagnosticos"> {
  return ds && ds.length > 0 ? { diagnosticos: ds } : {};
}

/**
 * LA PÁGINA DE UNA HERRAMIENTA QUE NO EDITA POR RUTA (`view_page`,
 * `undo_last_change`). Len 2.0 no tiene página activa: la que se dice en
 * `file_path`; si no se dice, la última escrita en este turno cuando eso es lo
 * que tiene sentido (deshacer), y si no, la que el dueño tiene abierta en el
 * editor — el «fichero abierto en el IDE» de Claude Code.
 */
export function paginaPedida(
  session: AgentSession,
  data: ProjectData,
  filePath: unknown,
  opts: { preferirLoEscrito: boolean },
): { ok: true; ruta: string; page: string | null } | { ok: false; error: string } {
  if (typeof filePath === "string" && filePath.trim() !== "") {
    const ruta = resolverRuta(filePath);
    const donde = paginaDeRuta(ruta);
    if (!donde || leerFichero(data, ruta) === null) {
      return { ok: false, error: noExiste(ruta, ficherosDelSitio(data)) };
    }
    return { ok: true, ruta, page: donde.page };
  }
  const escrito = opts.preferirLoEscrito ? session.escritos?.[0] : undefined;
  const donde = escrito ? paginaDeRuta(escrito) : null;
  if (escrito && donde) return { ok: true, ruta: escrito, page: donde.page };
  return { ok: true, ruta: rutaDePagina(session.page), page: session.page };
}

type Guardado =
  | {
      ok: true;
      html: string;
      page: string | null;
      cambio: "cambio" | "sin_cambio" | "no_se";
      versionPrevia: string | null;
      /** Cómo estaba el fichero antes de guardar; `null` si no existía. */
      previo: string | null;
      /** Los ids que el script busca y esta escritura dejó sin elemento. */
      referenciasRotas: readonly string[];
    }
  /** `ownerReason` (N41): lo que lee el dueño, cuando el fallo es suyo de entender. */
  | { ok: false; error: string; ownerReason?: OwnerReason };

/**
 * Guarda un fichero por el camino de siempre. Es `persistHtmlChange` sin la
 * sesión de un documento activo: aquí cada escritura dice a qué fichero va.
 * La usan también las herramientas que escriben sin ser Edit/Write
 * (`edit_image`, `undo_last_change`).
 */
export async function guardarFichero(
  session: AgentSession,
  deps: AgentDeps,
  data: ProjectData,
  ruta: string,
  contenido: string,
  opts: { crea: boolean; etiqueta: string },
): Promise<Guardado> {
  const donde = paginaDeRuta(ruta);
  if (!donde) {
    // Ni página ni fichero de la carpeta: se dice qué vale (folder.ts).
    const c = classifyFolderPath(ruta);
    return { ok: false, error: c.ok ? `Cannot write ${ruta} here.` : c.reason };
  }
  const page = donde.page;

  if (opts.crea && page !== null) {
    const check = validatePageSlug(page);
    if (!check.ok || check.slug !== page) {
      const buena = check.ok ? ` Did you mean /${check.slug}/index.html?` : "";
      return {
        ok: false,
        error: `Cannot create ${ruta}: "${page}" is not a valid page name — use lowercase letters, numbers and hyphens (1-40 characters), and not a reserved name.${buena}`,
      };
    }
    if (Object.keys(data.pages ?? {}).length >= MAX_SITE_PAGES) {
      return {
        ok: false,
        error: `Cannot create ${ruta}: this site already has the maximum of ${MAX_SITE_PAGES} pages.`,
        ownerReason: { code: "site_page_limit", limit: MAX_SITE_PAGES },
      };
    }
  }

  if (detectSlotPath(contenido)) {
    return { ok: false, error: "the HTML contains a reserved marker (data-slot-path)" };
  }
  const antes = leerFichero(data, ruta);
  const preparado = await preparePage(contenido, {
    renderChecks: false,
    ...(session.brief ? { brief: session.brief } : {}),
  });
  if (!preparado.ok) {
    return {
      ok: false,
      error:
        preparado.code === "reserved_marker"
          ? "the HTML contains a reserved marker (data-slot-path)"
          : `the HTML didn't pass the publishing gate (${preparado.code}${preparado.detail ? `: ${preparado.detail}` : ""})`,
    };
  }

  // Lo que escribe la terminal del USUARIO lleva su nombre en Versiones: ni
  // «Before AI edit» ni origen `chat`, que dirían que lo hizo Len.
  const delUsuario = session.autor === "usuario";
  // Y desde dónde: su terminal, el editor de la lente «Código» (la #18) o un
  // agente de fuera por el MCP.
  const { name: nombre, before: previa } = userEditLabels(session.desde);
  const guardado = await persistPage(
    {
      projectId: session.projectId,
      userId: session.userId,
      page,
      html: preparado.html,
      label: delUsuario ? `${nombre}: ${opts.etiqueta.replace(/^\S+\s/, "")}` : opts.etiqueta,
      ...(delUsuario ? { etiquetaPrevia: previa, fuente: "manual" as const } : {}),
    },
    deps,
  );
  if (!guardado.ok) return { ok: false, error: guardado.error };
  return {
    ok: true,
    html: guardado.html,
    page,
    cambio: guardado.cambio.estado,
    versionPrevia: guardado.versionPrevia,
    previo: antes,
    referenciasRotas: guardado.referenciasRotas,
  };
}
