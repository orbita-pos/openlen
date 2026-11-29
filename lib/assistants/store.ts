// THE PERSON'S OWN ASSISTANT (spec local 2026-11-06-asistente-propio): where it is kept. One assistant per project
// and, in phase 1, one project per assistant; its conversation with its owner is rows of its home project's chat
// under its own key, deleted with it.
import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { AssistantSettings } from "@/lib/projects/types";

import { inAgentChats } from "@/lib/agent-chats/store";
import type { FigureLook } from "@/lib/figure/look";
import { assistantSlug, cleanAssistantName, type AssistantInput } from "./names";
import { pruneHeard, readyNotices, type AskLenNotice, type ReadyNotice } from "./notices";

export type AssistantRow = typeof schema.assistants.$inferSelect;

const a = schema.assistants;

class Refused extends Error {
  constructor(readonly code: "name_taken" | "project_has_assistant") {
    super(code);
  }
}

export function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  return e.code === "23505" || e.cause?.code === "23505";
}

interface CreateCommon {
  personId: string;
  input: AssistantInput;
  /** Its memory to start with: what today's assistant of the project was taught (lib/assistants/knowledge.ts). */
  memory?: string;
  /** For an agent with a file, that goes in its note for visitors instead (~/.assistant/CUSTOMERS.md): it answers them
   *  from there, never from its memory (spec local 2026-11-19-agentes-para-todos, §6.7). */
  customerNote?: string;
  /** The morning summary, ticked in the creator (phase 4D, spec §6.9), and the language it was ticked in. */
  morningSummary?: boolean;
  locale?: string;
  /** The agent file it follows (spec local 2026-11-19-agentes-para-todos, §6.1). */
  agentType?: string | null;
}

/** An assistant AS BEFORE: its home is the page it serves. Her bubble on the page: on, unless born from the phone
 *  (Jesús 16/11, spec local 2026-11-16-movil-es-tu-asistente, §5.6). Absent = on, the web's rule of 11/11. */
interface CreateOnItsPage extends CreateCommon {
  projectId: string;
  onPage?: boolean;
}

/** An agent of the person's (spec local 2026-11-19-agentes-para-todos, §6.1–§6.3): its home is the person's space, and
 *  the page it attends, if any, is a row of its own. */
interface CreateInTheSpace extends CreateCommon {
  homeProjectId: string;
  served: { readonly projectId: string; readonly onPage: boolean } | null;
}

export async function createAssistant(
  given: CreateOnItsPage | CreateInTheSpace,
): Promise<{ ok: true; assistant: AssistantRow } | { ok: false; code: "name_taken" | "project_has_assistant" }> {
  const o = given;
  const home = "homeProjectId" in given ? given.homeProjectId : given.projectId;
  const served = "homeProjectId" in given ? given.served : { projectId: given.projectId, onPage: given.onPage ?? true };
  try {
    const assistant = await db.transaction(async (tx) => {
      let row: AssistantRow;
      try {
        [row] = await tx
          .insert(a)
          .values({
            personId: o.personId,
            homeProjectId: home,
            ...(o.agentType ? { agentType: o.agentType } : {}),
            slug: assistantSlug(o.input.name),
            name: o.input.name,
            tone: o.input.tone,
            // The look is the figure; `color` is her accent, always the look's, and `shape` is kept in step.
            look: o.input.look,
            color: o.input.look.color,
            shape: o.input.look.shape,
            ...(o.memory ? { memory: o.memory } : {}),
            ...(o.customerNote ? { customerNote: o.customerNote } : {}),
            ...(o.morningSummary ? { morningSummary: true, summaryLocale: o.locale ?? null } : {}),
          })
          .returning();
      } catch (err) {
        if (isUniqueViolation(err)) throw new Refused("name_taken");
        throw err;
      }
      // Born in the person's space from the home: no page (spec local 2026-11-19-agentes-para-todos, decision 7).
      if (!served) return row!;
      try {
        // Born on the page (11/11, Jesús: «encendido de una»): she is created from Len's card, where the owner asked for
        // an assistant for this page. The next publish bakes her bubble; until then her place says so. Born from the
        // phone, off (16/11): there she is made to pass requests to Len, not to answer the page's visitors.
        await tx.insert(schema.assistantProjects).values({ projectId: served.projectId, assistantId: row!.id, onPage: served.onPage });
      } catch (err) {
        if (isUniqueViolation(err)) throw new Refused("project_has_assistant");
        throw err;
      }
      return row!;
    });
    return { ok: true, assistant };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, code: err.code };
    throw err;
  }
}

/** Today's assistant of a project (`settings.assistant`): what it was taught becomes her memory (spec §6.4). */
export async function oldAssistantSettings(projectId: string): Promise<AssistantSettings | undefined> {
  const [row] = await db.select({ data: schema.projects.data }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  return row?.data?.settings?.assistant ?? undefined;
}

/** Today's assistant of a project goes off (spec §6.4): she takes its place in the same publish. One atomic write of
 *  one field, so no read-modify-write of the project's settings can lose it. `false` when it wasn't on. */
export async function switchOldAssistantOff(projectId: string): Promise<boolean> {
  const p = schema.projects;
  const done = await db
    .update(p)
    .set({ data: sql`jsonb_set(${p.data}, '{settings,assistant,enabled}', 'false'::jsonb)`, updatedAt: new Date() })
    .where(and(eq(p.id, projectId), sql`${p.data}->'settings'->'assistant'->>'enabled' = 'true'`))
    .returning({ id: p.id });
  return done.length > 0;
}

export async function assistantBySlug(personId: string, slug: string): Promise<AssistantRow | null> {
  const [row] = await db.select().from(a).where(and(eq(a.personId, personId), eq(a.slug, slug))).limit(1);
  return row ?? null;
}

/** RENAMING HER (phase 4D, spec §6.8), as Claude Code's /rename: the name changes and the id doesn't. Her address follows
 *  her name; the old slug is kept as an alias the page redirects from (`assistantByOldSlug`), and one she takes back
 *  stops being an alias. Only the case or the accents changed → the name changes, the address doesn't. */
export async function renameAssistant(
  id: string,
  personId: string,
  rawName: string,
): Promise<{ ok: true; name: string; slug: string } | { ok: false; error: "invalid" | "name_taken" | "not_found" }> {
  const name = cleanAssistantName(rawName);
  if (!name) return { ok: false, error: "invalid" };
  const slug = assistantSlug(name);
  const aliases = schema.assistantSlugAliases;
  try {
    return await db.transaction(async (tx) => {
      const [her] = await tx.select({ slug: a.slug }).from(a).where(and(eq(a.id, id), eq(a.personId, personId))).limit(1).for("update");
      if (!her) return { ok: false as const, error: "not_found" as const };
      if (her.slug !== slug) {
        await tx
          .insert(aliases)
          .values({ personId, slug: her.slug, assistantId: id })
          .onConflictDoUpdate({ target: [aliases.personId, aliases.slug], set: { assistantId: id, createdAt: new Date() } });
        await tx.delete(aliases).where(and(eq(aliases.personId, personId), eq(aliases.slug, slug)));
      }
      await tx.update(a).set({ name, slug, updatedAt: new Date() }).where(eq(a.id, id));
      return { ok: true as const, name, slug };
    });
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "name_taken" };
    throw err;
  }
}

/** Her figure, changed after she was created (phase 6): the look whole, and her accent with it. `false` when she isn't
 *  this person's. */
export async function setAssistantLook(id: string, personId: string, look: FigureLook): Promise<boolean> {
  const done = await db
    .update(a)
    .set({ look, color: look.color, shape: look.shape, updatedAt: new Date() })
    .where(and(eq(a.id, id), eq(a.personId, personId)))
    .returning({ id: a.id });
  return done.length > 0;
}

/** The morning summary's switch (phase 4D, spec §6.9): turning it on keeps the language it was turned on in; off keeps
 *  it. `false` when she isn't this person's. */
export async function setMorningSummary(id: string, personId: string, on: boolean, locale: string): Promise<boolean> {
  const done = await db
    .update(a)
    .set({ morningSummary: on, ...(on ? { summaryLocale: locale } : {}), updatedAt: new Date() })
    .where(and(eq(a.id, id), eq(a.personId, personId)))
    .returning({ id: a.id });
  return done.length > 0;
}

/** Where an old address of hers goes now: her live slug, or `null`. The page asks only when no live slug matches. */
export async function assistantByOldSlug(personId: string, slug: string): Promise<{ slug: string } | null> {
  const aliases = schema.assistantSlugAliases;
  const [row] = await db
    .select({ slug: a.slug })
    .from(aliases)
    .innerJoin(a, eq(a.id, aliases.assistantId))
    .where(and(eq(aliases.personId, personId), eq(aliases.slug, slug)))
    .limit(1);
  return row ?? null;
}

export async function assistantById(id: string): Promise<AssistantRow | null> {
  const [row] = await db.select().from(a).where(eq(a.id, id)).limit(1);
  return row ?? null;
}

/** Her file's first message is about to go: true for the one request that claims it, false for any other (two tabs, or
 *  the web and the phone, opening her at once). One UPDATE, so two at the same moment can't both win. There is nothing to
 *  claim for an assistant without a file, nor once her conversation has begun (an assistant of before has no openedAt). */
export async function claimOpening(id: string): Promise<boolean> {
  const m = schema.projectChatMessages;
  const rows = await db
    .update(a)
    .set({ openedAt: new Date() })
    .where(
      and(
        eq(a.id, id),
        sql`${a.openedAt} is null`,
        sql`${a.agentType} is not null`,
        sql`not exists (select 1 from ${m} where ${m.projectId} = ${a.homeProjectId} and ${inAgentChats(m.conversation, id)})`,
      ),
    )
    .returning({ id: a.id });
  return rows.length > 0;
}

/** Her opening was claimed but its turn ended before writing anything (no credits, the provider down): she can open again. */
export async function releaseOpening(id: string): Promise<void> {
  await db.update(a).set({ openedAt: null }).where(eq(a.id, id));
}

/** The newest first. */
export async function assistantsOf(personId: string): Promise<AssistantRow[]> {
  return db.select().from(a).where(eq(a.personId, personId)).orderBy(desc(a.createdAt));
}

export async function assistantOfProject(projectId: string): Promise<AssistantRow | null> {
  const p = schema.assistantProjects;
  const [row] = await db.select({ assistant: a }).from(p).innerJoin(a, eq(a.id, p.assistantId)).where(eq(p.projectId, projectId)).limit(1);
  return row?.assistant ?? null;
}

/** `false` when it is not this person's. Its conversation goes with it. */
export async function deleteAssistant(personId: string, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(a).where(and(eq(a.id, id), eq(a.personId, personId))).returning({ homeProjectId: a.homeProjectId });
    if (!gone) return false;
    const m = schema.projectChatMessages;
    await tx.delete(m).where(and(eq(m.projectId, gone.homeProjectId), inAgentChats(m.conversation, id)));
    await tx.delete(schema.agentChats).where(eq(schema.agentChats.assistantId, id));
    return true;
  });
}

export async function saveAssistantMemory(id: string, text: string): Promise<void> {
  await db.update(a).set({ memory: text, updatedAt: new Date() }).where(eq(a.id, id));
}

/** ~/.assistant/CUSTOMERS.md, replaced whole (spec local 2026-11-19-agentes-para-todos, §6.7). */
export async function saveAssistantCustomerNote(id: string, text: string): Promise<void> {
  await db.update(a).set({ customerNote: text, updatedAt: new Date() }).where(eq(a.id, id));
}

// HOW ITS ask_len REQUESTS END (lib/assistants/notices.ts): appended when passed, settled when Len's turn ends, handed
// to its next request and marked heard once — DeepSeek's «marked delivered once». A heard note stays a week for the
// phone's card (spec local 2026-11-16-movil-es-tu-asistente, §5.8.5).

/** Read-modify-write under the row's lock: two settlements never overwrite each other. */
async function withNotices(id: string, change: (notices: AskLenNotice[]) => AskLenNotice[]): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ notices: a.notices }).from(a).where(eq(a.id, id)).limit(1).for("update");
    if (!row) return;
    await tx.update(a).set({ notices: change(row.notices ?? []) }).where(eq(a.id, id));
  });
}

export async function addAssistantNotice(id: string, notice: AskLenNotice): Promise<void> {
  await withNotices(id, (all) => [...pruneHeard(all, new Date()), notice]);
}

export async function settleAssistantNotice(id: string, noticeId: string, patch: Partial<Pick<AskLenNotice, "status" | "closing" | "reason">>): Promise<void> {
  await withNotices(id, (all) => all.map((n) => (n.id === noticeId ? { ...n, ...patch } : n)));
}

export async function readyAssistantNotices(id: string, now: Date): Promise<ReadyNotice[]> {
  const [row] = await db.select({ notices: a.notices }).from(a).where(eq(a.id, id)).limit(1);
  return readyNotices(row?.notices ?? [], now);
}

export async function markAssistantNoticesHeard(id: string, ids: readonly string[], at: Date): Promise<void> {
  if (ids.length === 0) return;
  const heardAt = at.toISOString();
  await withNotices(id, (all) => all.map((n) => (ids.includes(n.id) && !n.heardAt ? { ...n, heardAt } : n)));
}

/** Len's row of her newest request to this project not yet settled, or null: a new request corrects it while it runs
 *  (spec local 2026-11-16-movil-es-tu-asistente, §5.4.8). */
export async function runningAssistantRequest(id: string, projectId: string): Promise<string | null> {
  const [row] = await db.select({ notices: a.notices }).from(a).where(eq(a.id, id)).limit(1);
  const unsettled = (row?.notices ?? []).filter((n) => n.status === "queued" && n.projectId === projectId && n.filaId);
  return unsettled.at(-1)?.filaId ?? null;
}

/** Her notes for these rows of Len's, heard or not: how each request ended, for the phone. */
export async function assistantNoticesByFila(id: string, filaIds: readonly string[]): Promise<AskLenNotice[]> {
  if (filaIds.length === 0) return [];
  const [row] = await db.select({ notices: a.notices }).from(a).where(eq(a.id, id)).limit(1);
  return (row?.notices ?? []).filter((n) => n.filaId !== undefined && filaIds.includes(n.filaId));
}
