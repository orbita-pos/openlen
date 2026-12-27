// A folder of the person's computer, as a project (spec local 2026-12-26-carpeta-a-openlen, §5). The first upload makes
// the project under the id of its own request, so one cut half-way and sent again doesn't make two. The next ones write
// what changed since, all of it or none, in one serializable transaction, and what somebody changed in OpenLen
// meanwhile is asked about, never written over.
import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";

import { classifyFolderPath } from "@/lib/agent/ficheros/folder";
import { ficherosDelSitio, leerFichero, paginaDeRuta, sinOpIds } from "@/lib/agent/ficheros/sitio";
import { detectCustomBuild } from "@/lib/agent/sync-app-shape";
import { despuesDeCambiar, listProjectFiles } from "@/lib/backend/files";
import { inTransaction, db, schema } from "@/lib/db";
import { MAX_PROJECT_BYTES, MAX_PROJECT_FILES } from "@/lib/files/limits";
import { projectUsageBytes } from "@/lib/files/quota";
import { extractTitle } from "@/lib/projects/create-from-html";
import { escribirDataSiNoSeMovio } from "@/lib/projects/escribir-data";
import { archiveFileVersions } from "@/lib/projects/file-versions";
import { folderFingerprint } from "@/lib/projects/files-hash";
import { classifyImportedProject, type ClassifiedImportShape } from "@/lib/projects/import-project";
import type { ProjectData, SitePage } from "@/lib/projects/types";
import { createVersion } from "@/lib/projects/versions";

import { hashOf, markOf, planUpload, readManifest, UPLOAD_PATH, type UploadManifest, type UploadPlan } from "./manifest";

export interface FolderUpload {
  readonly request: string;
  /** Its files as they are kept, and the hash of each as it was in the folder. */
  readonly files: Readonly<Record<string, string>>;
  readonly raw: Readonly<Record<string, string>>;
  /** Where what's compiled is; "" when there is nothing to compile first. */
  readonly out: string;
}

const CHUNK = 100;
const LABEL = "Uploaded from a folder";

type Files = Record<string, string>;

export interface Draft {
  readonly data: ProjectData;
  readonly files: Files;
}

/** All of a project's files, its pages too, or null for one that no folder can be uploaded to. */
export async function draftOf(projectId: string): Promise<(Draft & { title: string; subdomain: string | null; updatedAt: string }) | "gone" | "not_a_site"> {
  const p = schema.projects;
  const [row] = await db
    .select({ data: p.data, title: p.title, subdomain: p.subdomain, updatedAt: sql<string>`${p.updatedAt}::text` })
    .from(p)
    .where(eq(p.id, projectId))
    .limit(1);
  if (!row) return "gone";
  const data = row.data ?? { html: "" };
  if (data.tool || data.theme || data.space) return "not_a_site";
  const files: Files = { ...(await listProjectFiles(projectId)) };
  for (const path of ficherosDelSitio(data)) files[path] = sinOpIds(leerFichero(data, path) ?? "");
  return { ...row, data, files };
}

export const hashesOf = (files: Readonly<Files>): Files =>
  Object.fromEntries(Object.entries(files).filter(([path]) => path !== UPLOAD_PATH && !path.startsWith("/.openlen/")).map(([path, text]) => [path, hashOf(text)]));

export const theirsOf = (now: Readonly<Files>, plan: UploadPlan): Record<string, string | null> =>
  Object.fromEntries(plan.clash.map((path) => [path, now[path] ?? null]));

function shapeOf(files: Readonly<Files>, out: string): ClassifiedImportShape {
  if (!out) return classifyImportedProject(files, "html", null);
  const found = detectCustomBuild(files, "")?.build;
  return classifyImportedProject(files, "", { command: "npm run build", stack: "custom", ...found, outDir: out });
}

/** What was put in: `kept` stays as somebody left it in OpenLen, and so does what is known of it. */
function manifestOf(u: FolderUpload, now: Readonly<Files>, kept: readonly string[], before: UploadManifest | null): string {
  const files: Record<string, { raw: string; stored: string }> = {};
  for (const [path, raw] of Object.entries(u.raw)) if (Object.hasOwn(now, path)) files[path] = { raw, stored: hashOf(now[path]!) };
  for (const path of kept) {
    const was = before?.files[path];
    if (was) files[path] = was;
    else delete files[path];
  }
  return JSON.stringify({ v: 1, request: u.request, mark: markOf(u.raw, u.out), at: new Date().toISOString(), files } satisfies UploadManifest);
}

/** The files that wouldn't be seen where they are, and why. */
export function unserved(files: Readonly<Files>, paths: readonly string[]): string[] {
  return paths.flatMap((path) => {
    if (!Object.hasOwn(files, path) || path.startsWith("/tests/")) return [];
    const c = classifyFolderPath(path);
    return c.ok || paginaDeRuta(path) ? [] : [c.reason];
  });
}

async function insertFiles(projectId: string, files: Readonly<Files>): Promise<void> {
  const all = Object.entries(files);
  for (let i = 0; i < all.length; i += CHUNK) {
    await db
      .insert(schema.projectFiles)
      .values(all.slice(i, i + CHUNK).map(([path, content]) => ({ projectId, path, content })))
      .onConflictDoUpdate({
        target: [schema.projectFiles.projectId, schema.projectFiles.path],
        set: { content: sql`excluded."content"`, updatedAt: new Date() },
      });
  }
}

const codeOf = (error: unknown): string | undefined =>
  (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;

/** `other`: it was made already, with something else in it: this one is an update. */
export type Created = { readonly ok: true; readonly projectId: string; readonly title: string; readonly other?: boolean } | { readonly ok: false; readonly error: "taken" | "no_page" };

export async function createFromFolder(userId: string, u: FolderUpload, title: string): Promise<Created> {
  const shape = shapeOf(u.files, u.out);
  if (shape.lane === "code") return { ok: false, error: "no_page" };
  const name = title.trim().slice(0, 120) || extractTitle(shape.data.html) || "Imported project";
  const known = async (): Promise<Created | null> => {
    const [row] = await db.select({ userId: schema.projects.userId, title: schema.projects.title }).from(schema.projects).where(eq(schema.projects.id, u.request)).limit(1);
    if (!row) return null;
    const m = row.userId === userId ? readManifest(await listProjectFiles(u.request, UPLOAD_PATH)) : null;
    return m?.request === u.request ? { ok: true, projectId: u.request, title: row.title, other: m.mark !== markOf(u.raw, u.out) } : { ok: false, error: "taken" };
  };
  const already = await known();
  if (already) return already;
  try {
    await inTransaction(async () => {
      await db.insert(schema.projects).values({
        id: u.request, userId, title: name, brief: `Imported project (${shape.stack})`, thumbnailUrl: null,
        tags: ["import", "folder", shape.stack], status: "draft", data: shape.data, filesHash: folderFingerprint(shape.folderFiles),
      });
      await insertFiles(u.request, { ...shape.folderFiles, [UPLOAD_PATH]: manifestOf(u, u.files, [], null) });
      if (shape.data.html) await createVersion({ projectId: u.request, html: shape.data.html, label: LABEL, source: "initial" });
    });
  } catch (error) {
    // The same one, sent twice at the same time.
    const other = ["23505", "40001", "40P01"].includes(codeOf(error) ?? "") ? await known() : null;
    if (other) return other;
    throw error;
  }
  despuesDeCambiar(u.request, Object.keys(shape.folderFiles));
  return { ok: true, projectId: u.request, title: name };
}

export type Updated =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: "gone" | "not_a_site" | "no_page" | "full" | "busy" }
  | { readonly ok: false; readonly error: "clash" };

class Moved extends Error {}

/** What the person was told that had been changed in OpenLen too, and chose to replace: each file as it was there, by
 *  its hash (null: removed). One that changed again since isn't what they saw. */
export type Seen = Readonly<Record<string, string | null>>;

export async function updateFromFolder(projectId: string, u: FolderUpload, over: Seen): Promise<Updated> {
  for (let turn = 0; turn < 3; turn++) {
    try {
      return await inTransaction(() => update(projectId, u, over));
    } catch (error) {
      if (!(error instanceof Moved) && !["40001", "40P01"].includes(codeOf(error) ?? "")) throw error;
      await new Promise((done) => setTimeout(done, 20 + Math.random() * 60));
    }
  }
  return { ok: false, error: "busy" };
}

async function update(projectId: string, u: FolderUpload, over: Seen): Promise<Updated> {
  const draft = await draftOf(projectId);
  if (typeof draft === "string") return { ok: false, error: draft };
  const before = readManifest(draft.files);
  if (before?.request === u.request && before.mark === markOf(u.raw, u.out)) return { ok: true };
  const now = hashesOf(draft.files);
  const plan = planUpload(before, now, u.raw);
  const seen = theirsOf(now, plan);
  if (plan.clash.some((path) => !Object.hasOwn(over, path) || over[path] !== seen[path])) return { ok: false, error: "clash" };

  const merged: Files = { ...draft.files };
  for (const path of [...plan.added, ...plan.changed, ...plan.gone, ...plan.clash]) {
    if (Object.hasOwn(u.files, path)) merged[path] = u.files[path]!;
    else delete merged[path];
  }
  merged[UPLOAD_PATH] = manifestOf(u, merged, plan.kept, before);
  const shape = shapeOf(merged, u.out);
  if (shape.lane === "code") return { ok: false, error: "no_page" };
  if (Object.keys(merged).length > MAX_PROJECT_FILES) return { ok: false, error: "full" };

  // The pages: the ones that didn't change stay as they were, with what else is known of each.
  const { app, build, pages: was = {}, ...rest } = draft.data;
  const same = (old: string | undefined, html: string) => (old !== undefined && sinOpIds(old) === html ? old : html);
  const pages: Record<string, SitePage> = {};
  for (const [slug, page] of Object.entries(shape.data.pages ?? {})) pages[slug] = { ...was[slug], html: same(was[slug]?.html, page.html) };
  const data: ProjectData = {
    ...rest,
    html: same(draft.data.html, shape.data.html),
    ...(Object.keys(pages).length > 0 ? { pages } : {}),
    ...(shape.data.app ? { app: { ...app, ...shape.data.app, ...(app ? { catalogo: app.catalogo } : {}) } } : {}),
    ...(shape.data.build ? { build: { ...build, ...shape.data.build } } : {}),
  };
  const written = await escribirDataSiNoSeMovio({ projectId, data, baseUpdatedAt: draft.updatedAt });
  if (!written.ok) throw new Moved();
  for (const [slug, old, now] of [
    [null, draft.data.html, data.html] as const,
    ...[...new Set([...Object.keys(was), ...Object.keys(pages)])].map((s) => [s, was[s]?.html ?? "", pages[s]?.html ?? ""] as const),
  ]) {
    if (old === now) continue;
    // What there was, unless it is kept already, and what there is.
    for (const html of [old, now]) if (html) await createVersion({ projectId, html, page: slug, label: LABEL, source: "manual" });
  }

  const files = await listProjectFiles(projectId);
  const put = Object.fromEntries(Object.entries(shape.folderFiles).filter(([path, text]) => files[path] !== text));
  const gone = Object.keys(files).filter((path) => !Object.hasOwn(shape.folderFiles, path));
  const touched = [...Object.keys(put), ...gone].filter((path) => path !== UPLOAD_PATH);
  await archiveFileVersions({ projectId, files: Object.fromEntries(touched.map((path) => [path, files[path] ?? null])), label: LABEL, source: "manual" });
  await insertFiles(projectId, put);
  for (let i = 0; i < gone.length; i += CHUNK) {
    await db.delete(schema.projectFiles).where(and(eq(schema.projectFiles.projectId, projectId), inArray(schema.projectFiles.path, gone.slice(i, i + CHUNK))));
  }
  await db.update(schema.projects).set({ filesHash: folderFingerprint(shape.folderFiles) }).where(eq(schema.projects.id, projectId));
  if ((await projectUsageBytes(projectId)) > MAX_PROJECT_BYTES) throw new Full();
  despuesDeCambiar(projectId, touched);
  return { ok: true };
}

/** Thrown, so that nothing of it stays. */
export class Full extends Error {}

/** Installing what an app imports writes its /package.json: that change is ours, and no reason to ask the next time. */
export async function rememberInstalled(projectId: string, path: string): Promise<void> {
  await inTransaction(async () => {
    const files = await listProjectFiles(projectId);
    const m = readManifest(files);
    const was = m?.files[path];
    if (!m || !was || files[path] === undefined) return;
    await insertFiles(projectId, { [UPLOAD_PATH]: JSON.stringify({ ...m, files: { ...m.files, [path]: { ...was, stored: hashOf(files[path]!) } } }) });
  });
}
