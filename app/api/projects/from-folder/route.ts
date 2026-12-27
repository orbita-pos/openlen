// A folder of the person's computer to their account (spec local 2026-12-26-carpeta-a-openlen): Len Desktop asks with
// its key. PUT says what uploading it would change; POST does it. Nothing here publishes.
import { z } from "zod";

import { erroresDeLaApp, problemasDelCascaron } from "@/lib/agent/compila-la-app";
import { installAfterTerminalSave } from "@/lib/agent/herramientas-de-ficheros";
import { realDeps } from "@/lib/agent/tools";
import { textoDeDiagnostico } from "@/lib/apps/compilador";
import { PACKAGE_JSON_PATH } from "@/lib/apps/npm/paths";
import { isBlobPointer } from "@/lib/files/blob-pointer";
import { folderUploadEnabled } from "@/lib/folder-upload/enabled";
import { planUpload, readManifest } from "@/lib/folder-upload/manifest";
import { createFromFolder, draftOf, Full, hashesOf, rememberInstalled, theirsOf, unserved, updateFromFolder } from "@/lib/folder-upload/save";
import { topeDeIngestion } from "@/lib/ingestion/tope";
import { mcpAgentSession } from "@/lib/mcp/session";
import { accountMark } from "@/lib/movil/account-mark";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { exigirAcceso } from "@/lib/projects/acceso";
import { conAutor } from "@/lib/projects/autor-del-cambio";
import { buildOutputFiles, formatReservedCollisionError, validateOutDir } from "@/lib/projects/build-output";
import { MAX_IMPORT_FILES, MAX_IMPORT_ZIP_BYTES } from "@/lib/projects/import-filter";
import { extractZipArchive, storedEntries } from "@/lib/projects/import-project";
import { subdomainFromTitle } from "@/lib/publish/base-host";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS = {
  unauthorized: 401, read_only: 403, off: 404, gone: 404, invalid: 400, secrets: 400, no_page: 400, not_a_site: 409, clash: 409,
  taken: 409, too_big: 413, full: 413, quota: 429, busy: 503,
} as const;
type Refusal = keyof typeof STATUS;
const HEADERS = { "cache-control": "no-store" };
const refuse = (code: Refusal, more: object = {}): Response => Response.json({ ...more, error: code, code }, { status: STATUS[code], headers: HEADERS });

/** What a clash brings of each file, for an agent to put both together. */
const MAX_READ_CHARS = 1_000_000;
const MAX_ERRORS = 20;

const PreviewSchema = z.object({
  project: z.string().max(100).nullish(),
  files: z.record(z.string().max(1100), z.string().regex(/^[0-9a-f]{64}$/)).refine((f) => Object.keys(f).length <= MAX_IMPORT_FILES),
  read: z.boolean().optional(),
});

const listed = (text: string): unknown => {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return null;
  }
};

/** The request with its body cut where it is too much, whatever its headers say. */
function atMost(req: Request, bytes: number): { readonly body: Response; readonly over: () => boolean } {
  let read = 0;
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, to) {
      read += chunk.byteLength;
      if (read > bytes) to.error(new Error("too big"));
      else to.enqueue(chunk);
    },
  });
  const type = req.headers.get("content-type") ?? "";
  return { body: new Response(req.body?.pipeThrough(count) ?? null, { headers: { "content-type": type } }), over: () => read > bytes };
}
const MOST_ASKED = 8_000_000;

async function mayWrite(projectId: string, userId: string): Promise<{ ownerId: string } | Response> {
  const may = await exigirAcceso(projectId, userId, "editar");
  return may instanceof Response ? refuse(may.status === 403 ? "read_only" : "gone") : { ownerId: may.duenoId };
}

export const PUT = paraLaApp(async (req: Request): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return refuse("unauthorized");
  if (!folderUploadEnabled()) return refuse("off");
  const asked = PreviewSchema.safeParse(await atMost(req, MOST_ASKED).body.json().catch(() => null));
  if (!asked.success) return refuse("invalid");
  const { project, files, read } = asked.data;
  const who = accountMark(userId);
  if (!project) return Response.json({ who, project: null }, { headers: HEADERS });
  const may = await mayWrite(project, userId);
  if (may instanceof Response) return may;
  const draft = await draftOf(project);
  if (typeof draft === "string") return refuse(draft);
  const now = hashesOf(draft.files);
  const { clash, ...plan } = planUpload(readManifest(draft.files), now, files);
  const texts: Record<string, string | null> = {};
  if (read) {
    let left = MAX_READ_CHARS;
    for (const path of clash) {
      const text = draft.files[path];
      if (text === undefined || isBlobPointer(text) || text.length > left) texts[path] = null;
      else [texts[path], left] = [text, left - text.length];
    }
  }
  return Response.json({ who, project: { id: project, title: draft.title, subdomain: draft.subdomain }, ...plan, clash: theirsOf(now, { ...plan, clash }), ...(read ? { texts } : {}) }, { headers: HEADERS });
});

/** What has to be fixed in the folder before it can be published. */
async function errorsOf(projectId: string, userId: string, ownerId: string, uploaded: readonly string[]): Promise<string[]> {
  let draft = await draftOf(projectId);
  if (typeof draft === "string") return [];
  const { app, build } = draft.data;
  if (build?.outDir) {
    const { reservedCollisions } = buildOutputFiles(draft.files, build.outDir);
    return reservedCollisions.length > 0 ? [formatReservedCollisionError(build.outDir, reservedCollisions)] : [];
  }
  const said = unserved(draft.files, uploaded);
  if (app) {
    await installAfterTerminalSave(mcpAgentSession({ projectId, ownerId, personId: userId, app }), realDeps()).catch((error: unknown) => {
      console.error("[from-folder] installing failed", error);
    });
    await rememberInstalled(projectId, PACKAGE_JSON_PATH);
    draft = await draftOf(projectId);
    if (typeof draft === "string") return [];
    const { "/index.html": shell = "", ...folder } = draft.files;
    said.push(...[...erroresDeLaApp(app, folder), ...problemasDelCascaron(app, shell, folder)].map(textoDeDiagnostico));
  }
  return said.slice(0, MAX_ERRORS);
}

export const POST = paraLaApp(async (req: Request): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return refuse("unauthorized");
  if (!folderUploadEnabled()) return refuse("off");
  const sent = atMost(req, MAX_IMPORT_ZIP_BYTES + 2_000_000);
  const form = await sent.body.formData().catch(() => null);
  if (sent.over()) return refuse("too_big");
  const text = (name: string) => {
    const v = form?.get(name);
    return typeof v === "string" ? v : "";
  };
  const file = form?.get("file");
  const request = z.string().uuid().safeParse(text("request").toLowerCase());
  const out = validateOutDir(text("out"));
  const over = z.record(z.string(), z.string().nullable()).safeParse(listed(text("over")));
  if (!(file instanceof File) || !request.success || !out.ok || !over.success) return refuse("invalid");
  const project = text("project") || null;
  const may = project ? await mayWrite(project, userId) : { ownerId: userId };
  if (may instanceof Response) return may;
  if (await topeDeIngestion(userId)) return refuse("quota");

  const read = await extractZipArchive(new Uint8Array(await file.arrayBuffer()), { folder: true });
  if (!read.ok) {
    if (read.error === "secrets") return refuse("secrets", { found: read.found });
    return refuse(["zip_too_large", "too_large", "too_many_files"].includes(read.error) ? "too_big" : "invalid");
  }
  const { entries } = read.archive;
  const upload = {
    request: request.data,
    files: await storedEntries(entries),
    raw: Object.fromEntries(entries.map((e) => [e.path, e.raw!])),
    out: out.outDir,
  };
  // Of the platform's own pages alone (invariant 4).
  if (Object.entries(upload.files).some(([path, t]) => /\.html?$/i.test(path) && t.includes("data-slot-path="))) return refuse("invalid");

  return conAutor(userId, async () => {
    let projectId = project;
    let update = project;
    if (!project) {
      const made = await createFromFolder(userId, upload, text("title"));
      if (!made.ok) return refuse(made.error);
      projectId = made.projectId;
      if (made.other) update = projectId;
    }
    if (update) {
      const done = await updateFromFolder(update, upload, over.data).catch((error: unknown) => {
        if (error instanceof Full) return { ok: false, error: "full" } as const;
        throw error;
      });
      if (!done.ok) return refuse(done.error);
    }
    const errors = await errorsOf(projectId!, userId, may.ownerId, Object.keys(upload.files));
    const now = await draftOf(projectId!);
    if (typeof now === "string") return refuse(now);
    return Response.json(
      { who: accountMark(userId), projectId, title: now.title, subdomain: now.subdomain, suggested: subdomainFromTitle(now.title), errors },
      { headers: HEADERS },
    );
  });
});

export const OPTIONS = respuestaPrevia;
