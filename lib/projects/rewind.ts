// The database side of `rewind-plan.ts`: which turns come from a message on, whether how everything was is still kept,
// and the undo of all of them in the one statement a turn's «Deshacer» uses.
import "server-only";

import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { originalRowId } from "./copied-row";
import { archivarHistoria, escribirDeshacer, podarTurnos } from "./deshacer-turno";
import { planearDeshacer, RUTA_FORMA, type CambioDelTurno } from "./deshacer-turno-plan";
import { planRewind } from "./rewind-plan";
import type { ProjectData } from "./types";

const TRIES = 3;

export interface RewoundRow {
  readonly id: string;
  readonly createdAt: Date;
  /** It changed nothing, by its own account. */
  readonly noChange: boolean;
}

/** The rows of a chat from this one on, in order. Empty: it isn't one of its messages that a person wrote to Len. */
export async function rowsFrom(projectId: string, chatId: string, rowId: string): Promise<readonly RewoundRow[]> {
  const t = schema.projectChatMessages;
  const from = sql`(${t.createdAt}, ${t.id}) >= (select c."createdAt", c."id" from "projectChatMessages" c where c."id" = ${rowId} and c."projectId" = ${projectId} and c."conversation" = ${chatId})`;
  const rows = await db
    .select({ id: t.id, createdAt: t.createdAt, noDocChange: t.noDocChange, tipo: t.tipo, origen: t.origen })
    .from(t)
    .where(and(eq(t.projectId, projectId), eq(t.conversation, chatId), from))
    .orderBy(asc(t.createdAt), asc(t.id));
  if (rows[0]?.id !== rowId || rows[0].tipo || rows[0].origen) return [];
  return rows.map((r) => ({ id: r.id, createdAt: r.createdAt, noChange: r.noDocChange === true || r.tipo !== null }));
}

export type RewindCant = { readonly cant: "nothing" | "unknown" | "gone" | "raced"; readonly names?: undefined } | { readonly cant: "clash"; readonly names: readonly string[] };
export interface RewindLook {
  /** What goes back; `gone`: it didn't exist. */
  readonly files: readonly { readonly path: string; readonly gone: boolean }[];
  /** What was changed and doesn't. */
  readonly stays: readonly string[];
}

const shown = (path: string) => path !== RUTA_FORMA;

async function changesOf(projectId: string, rows: readonly RewoundRow[]): Promise<readonly (readonly CambioDelTurno[])[] | null> {
  const t = schema.projectTurnChanges;
  const ids = rows.map((r) => originalRowId(r.id));
  const kept = await db
    .select({ turnId: t.turnId, ruta: t.path, antes: t.contentBefore, despues: t.contentAfter, deshacible: t.undoable })
    .from(t)
    .where(and(eq(t.projectId, projectId), inArray(t.turnId, ids)));
  // The oldest are pruned first. One that says it changed something and has nothing kept was pruned, unless something
  // older than it is still there (then what it changed it left as it was).
  const without = rows.find((r) => !r.noChange && !kept.some((k) => k.turnId === originalRowId(r.id)));
  if (without) {
    const [older] = await db.select({ id: t.id }).from(t).where(and(eq(t.projectId, projectId), lt(t.createdAt, without.createdAt))).limit(1);
    if (!older) return null;
  }
  return ids.map((id) => kept.filter((k) => k.turnId === id));
}

async function look(projectId: string, ownerId: string, turns: readonly (readonly CambioDelTurno[])[]) {
  const [project] = await db
    .select({ data: schema.projects.data, updatedAt: sql<string>`${schema.projects.updatedAt}::text` })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, ownerId)))
    .limit(1);
  if (!project) return null;
  const rows = await db.select({ path: schema.projectFiles.path, content: schema.projectFiles.content }).from(schema.projectFiles).where(eq(schema.projectFiles.projectId, projectId));
  const ficheros = Object.fromEntries(rows.map((f) => [f.path, f.content]));
  const data = (project.data ?? { html: "" }) as ProjectData;
  return { data, ficheros, base: project.updatedAt, plan: planRewind(turns, { data, ficheros }) };
}

const cantOf = (names: readonly string[]): RewindCant => ({ cant: "clash", names: names.filter(shown) });

/** What would go back. Nothing is written. */
export async function lookAtRewind(projectId: string, ownerId: string, rows: readonly RewoundRow[]): Promise<RewindLook | RewindCant> {
  const turns = await changesOf(projectId, rows);
  if (!turns) return { cant: "unknown" };
  const now = await look(projectId, ownerId, turns);
  if (!now) return { cant: "gone" };
  if (!now.plan.ok) return cantOf(now.plan.clash);
  if (now.plan.changes.length === 0) return { cant: "nothing" };
  return { files: now.plan.changes.filter((c) => shown(c.ruta)).map((c) => ({ path: c.ruta, gone: c.antes === null })), stays: now.plan.stays };
}

export interface Rewound {
  /** The pages as they are now (null: the home), for the canvas. */
  readonly pages: readonly { readonly page: string | null; readonly html: string }[];
  readonly folder: boolean;
  /** Undoing this one puts everything back. */
  readonly undoId: string;
}

/** Undoes them all, or nothing. */
export async function rewindProject(projectId: string, ownerId: string, rows: readonly RewoundRow[]): Promise<Rewound | RewindCant> {
  const turns = await changesOf(projectId, rows);
  if (!turns) return { cant: "unknown" };
  for (let i = 0; i < TRIES; i++) {
    const now = await look(projectId, ownerId, turns);
    if (!now) return { cant: "gone" };
    if (!now.plan.ok) return cantOf(now.plan.clash);
    if (now.plan.changes.length === 0) return { cant: "nothing" };
    const plan = planearDeshacer(now.plan.changes, now);
    if (!plan.ok) return { cant: "raced" };
    const undoId = randomUUID();
    const wrote = await escribirDeshacer({ projectId, userId: ownerId, turnId: rows.map((r) => originalRowId(r.id)), plan, base: now.base, ficheros: now.ficheros, deshacerId: undoId });
    if (wrote.actualizado !== 1) continue;
    await archivarHistoria(projectId, plan, now.plan.changes);
    await podarTurnos(projectId).catch(() => undefined);
    return { pages: plan.paginas, folder: plan.ficheros.length > 0, undoId };
  }
  return { cant: "raced" };
}
