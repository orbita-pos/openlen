// WHERE CHILD CHATS KEEP THEIR STATE (spec local 2026-12-24-chats-hijos): in their own `agentChats` row. Their
// assignment and their results are rows of the mailbox between chats (`chatPeerMessages`, `kind`).
import "server-only";

import { and, count, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { AgentChatRow } from "@/lib/db/schema";

import { CHILD_WAKES_MAX, type ChildState } from "./policy";

const c = schema.agentChats;
const m = schema.chatPeerMessages;

/** Every chat of Len's in the project, with what a family is made of. */
export async function chatFamily(projectId: string): Promise<{ id: string; parentChatId: string | null; childState: ChildState | null }[]> {
  return db
    .select({ id: c.id, parentChatId: c.parentChatId, childState: c.childState })
    .from(c)
    .where(and(eq(c.projectId, projectId), isNull(c.assistantId), isNull(c.deletedAt)));
}

export async function setChildState(id: string, state: ChildState | null): Promise<void> {
  await db.update(c).set({ childState: state }).where(eq(c.id, id));
}

/** Its chat was opened: what it had to say was seen. That it works stays. */
export async function clearSeenState(id: string): Promise<void> {
  await db.update(c).set({ childState: null }).where(and(eq(c.id, id), inArray(c.childState, ["waiting", "done", "stopped"])));
}

/** The mode its next server turn runs in (null: Len). */
export async function setChatMode(id: string, mode: string | null): Promise<void> {
  await db.update(c).set({ mode }).where(eq(c.id, id));
}

/** How many chats `parentId` opened since `since`, deleted ones included: deleting is no way to open more. */
export async function startsSince(parentId: string, since: Date | null): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(c)
    .where(and(eq(c.parentChatId, parentId), since ? gt(c.createdAt, since) : undefined));
  return row?.n ?? 0;
}

/** The results that wait for `parentId` and may wake it, oldest first. */
export async function unreadWakingReports(parentId: string): Promise<(typeof m.$inferSelect)[]> {
  return db
    .select()
    .from(m)
    .where(and(eq(m.toChatId, parentId), eq(m.kind, "report"), eq(m.wakes, true), eq(m.status, "held")))
    .orderBy(m.createdAt);
}

/** Spends one of the wakes a chat has since its person last wrote (`touchChat` gives them back); false when none is left. */
export async function takeWake(parentId: string): Promise<boolean> {
  const rows = await db
    .update(c)
    .set({ childWakes: sql`${c.childWakes} + 1` })
    .where(and(eq(c.id, parentId), isNull(c.deletedAt), lt(c.childWakes, CHILD_WAKES_MAX)))
    .returning({ id: c.id });
  return rows.length > 0;
}

export async function workingChildren(): Promise<AgentChatRow[]> {
  return db.select().from(c).where(and(eq(c.childState, "working"), isNull(c.deletedAt)));
}
