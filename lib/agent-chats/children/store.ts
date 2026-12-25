// WHERE CHILD CHATS KEEP THEIR STATE (spec local 2026-12-24-chats-hijos): in their own `agentChats` row. Their
// assignment and their results are rows of the mailbox between chats (`chatPeerMessages`, `kind`).
import "server-only";

import { and, count, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { AgentChatRow } from "@/lib/db/schema";

import { PEER_HELD_DAYS } from "../peer-messages/policy";
import { toMessage, type PeerChatMessage } from "../peer-messages/store";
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

/** How many chats `parentId` opened since `since`, deleted ones included: deleting is no way to open more. */
export async function startsSince(parentId: string, since: Date | null): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(c)
    .where(and(eq(c.parentChatId, parentId), since ? gt(c.createdAt, since) : undefined));
  return row?.n ?? 0;
}

const unread = () => and(eq(m.kind, "report"), inArray(m.status, ["pending", "held"]), gte(m.createdAt, new Date(Date.now() - PEER_HELD_DAYS * 86_400_000)));

/** The results that wait for `parentId`, oldest first; not the ones already on their way. */
export async function unreadReports(parentId: string): Promise<PeerChatMessage[]> {
  const rows = await db.select().from(m).where(and(eq(m.toChatId, parentId), unread())).orderBy(m.createdAt);
  return rows.map(toMessage);
}

/** The chats that have results that may wake them. */
export async function parentsWithReports(): Promise<string[]> {
  const rows = await db.selectDistinct({ id: m.toChatId }).from(m).where(and(unread(), eq(m.wakes, true)));
  return rows.map((r) => r.id);
}

/** Drops what this child had left for its parent and nobody read; whether any of it was to wake the parent. */
export async function supersedeReports(childId: string, parentId: string): Promise<boolean> {
  const rows = await db
    .update(m)
    .set({ status: "expired" })
    .where(and(eq(m.fromChatId, childId), eq(m.toChatId, parentId), unread()))
    .returning({ wakes: m.wakes });
  return rows.some((r) => r.wakes);
}

export async function markReportsDelivering(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(m)
    .set({ status: "delivering", deliveringAt: new Date() })
    .where(and(inArray(m.id, [...ids]), inArray(m.status, ["pending", "held"])));
}

/** How many of the chats `parentId` opened are working. */
export async function childrenWorking(parentId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(c)
    .where(and(eq(c.parentChatId, parentId), eq(c.childState, "working"), isNull(c.deletedAt)));
  return row?.n ?? 0;
}

/** A message is on its way to this chat. */
export async function hasIncoming(chatId: string): Promise<boolean> {
  const [row] = await db.select({ id: m.id }).from(m).where(and(eq(m.toChatId, chatId), eq(m.status, "delivering"))).limit(1);
  return row !== undefined;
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
