// THE NUMBERS, THEIR CHATS AND WHAT IS WRITTEN IN THEM (`assistantWhatsapp…`). Plain queries.
import "server-only";

import { createHash } from "node:crypto";

import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import { VISIT_RETENTION_DAYS } from "@/lib/assistants/visitor/store";
import { db, schema } from "@/lib/db";

import type { Contact, WhatsappEvent } from "./kapso";

const n = schema.assistantWhatsapp;
const c = schema.assistantWhatsappChats;
const m = schema.assistantWhatsappMessages;

export type NumberRow = typeof n.$inferSelect;
export type ChatRow = typeof c.$inferSelect;
export type MessageRow = typeof m.$inferSelect;

/** Answered messages stay this long, empty, only so that the same one sent again starts nothing. */
const KEEP_DONE_MS = 7 * 24 * 3_600_000;

export async function numberOfAssistant(assistantId: string): Promise<NumberRow | null> {
  const [row] = await db.select().from(n).where(eq(n.assistantId, assistantId)).limit(1);
  return row ?? null;
}

export async function numberByHook(hookKey: string): Promise<NumberRow | null> {
  const [row] = await db.select().from(n).where(eq(n.hookKey, hookKey)).limit(1);
  return row ?? null;
}

/** Begins connecting; the one already begun stays. */
export async function beginNumber(row: Pick<NumberRow, "assistantId" | "customerId" | "hookKey" | "hookSecret" | "locale">): Promise<void> {
  await db.insert(n).values(row).onConflictDoNothing();
}

/** False when that number already answers for another assistant. */
export async function finishNumber(assistantId: string, number: { id: string; display: string }, now: Date): Promise<boolean> {
  const [taken] = await db.select({ id: n.assistantId }).from(n).where(eq(n.numberId, number.id)).limit(1);
  if (taken && taken.id !== assistantId) return false;
  await db.update(n).set({ numberId: number.id, number: number.display, connectedAt: now }).where(eq(n.assistantId, assistantId));
  return true;
}

export async function deleteNumber(assistantId: string): Promise<void> {
  await db.delete(n).where(eq(n.assistantId, assistantId));
}

const isThem = (who: Contact) => or(...(who.userId ? [eq(c.userId, who.userId)] : []), ...(who.phone ? [eq(c.phone, who.phone)] : []));

/** That customer's chat, made the first time. WhatsApp may name the same person by phone, by id or by both. */
export async function chatWith(assistantId: string, who: Contact, name: string | null): Promise<ChatRow> {
  const find = async () => (await db.select().from(c).where(and(eq(c.assistantId, assistantId), isThem(who))).orderBy(asc(c.createdAt)).limit(1))[0];
  const known = await find();
  if (known) {
    const news = { ...(who.phone && !known.phone ? { phone: who.phone } : {}), ...(who.userId && !known.userId ? { userId: who.userId } : {}), ...(name && name !== known.name ? { name } : {}) };
    if (Object.keys(news).length > 0) await db.update(c).set(news).where(eq(c.id, known.id));
    return { ...known, ...news };
  }
  const visitorId = `wa:${createHash("sha256").update(`${assistantId}|${who.userId ?? who.phone}`).digest("hex").slice(0, 40)}`;
  await db.insert(c).values({ assistantId, visitorId, phone: who.phone, userId: who.userId, name }).onConflictDoNothing();
  const [row] = await db.select().from(c).where(and(eq(c.assistantId, assistantId), eq(c.visitorId, visitorId))).limit(1);
  if (!row) throw new Error("the chat could not be kept");
  return row;
}

export async function chatById(id: string): Promise<ChatRow | null> {
  const [row] = await db.select().from(c).where(eq(c.id, id)).limit(1);
  return row ?? null;
}

export async function chatsOfVisitors(assistantId: string, visitorIds: readonly string[]): Promise<Map<string, ChatRow>> {
  const ids = visitorIds.filter((id) => id.startsWith("wa:"));
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(c).where(and(eq(c.assistantId, assistantId), inArray(c.visitorId, ids)));
  return new Map(rows.map((r) => [r.visitorId, r]));
}

/** The owner wrote there (a time), or lets the assistant answer again (null). */
export async function setOwnerAt(chatId: string, at: Date | null): Promise<void> {
  await db.update(c).set({ ownerAt: at }).where(eq(c.id, chatId));
}

/** False when it was already written down. The owner's own is only noted: it needs no answer. */
export async function recordEvent(chatId: string, ev: WhatsappEvent, now: Date = new Date()): Promise<boolean> {
  await db.delete(m).where(and(eq(m.chatId, chatId), lt(m.doneAt, new Date(now.getTime() - KEEP_DONE_MS))));
  const mine = ev.by === "owner";
  const rows = await db
    .insert(m)
    .values({ chatId, waId: ev.waId, text: mine ? "" : ev.text, audioId: ev.audioId, at: ev.at, ...(mine ? { doneAt: now } : {}) })
    .onConflictDoNothing()
    .returning({ id: m.id });
  if (rows.length > 0 && !mine) await db.update(c).set({ lastInboundAt: sql`greatest(${c.lastInboundAt}, ${ev.at.toISOString()}::timestamptz)` }).where(eq(c.id, chatId));
  return rows.length > 0;
}

/** Chats as old as the visits that are forgotten (lib/assistants/visitor/store.ts). */
export async function forgetOldChats(assistantId: string, now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - VISIT_RETENTION_DAYS * 86_400_000);
  await db.delete(c).where(and(eq(c.assistantId, assistantId), lt(sql`coalesce(${c.lastInboundAt}, ${c.createdAt})`, sql`${cutoff.toISOString()}::timestamptz`)));
}

/** What nobody has taken yet, in the order it was written. */
export async function waitingMessages(chatId: string): Promise<MessageRow[]> {
  return db.select().from(m).where(and(eq(m.chatId, chatId), isNull(m.turnId), isNull(m.doneAt))).orderBy(asc(m.at), asc(m.createdAt)).limit(20);
}

export async function takeMessages(ids: readonly string[], turnId: string): Promise<void> {
  await db.update(m).set({ turnId }).where(inArray(m.id, [...ids]));
}

export async function saveReply(turnId: string, reply: string): Promise<void> {
  await db.update(m).set({ reply }).where(eq(m.id, turnId));
}

export async function countSentPart(turnId: string): Promise<void> {
  await db.update(m).set({ sentParts: sql`${m.sentParts} + 1` }).where(eq(m.id, turnId));
}

/** Answered, or left to the owner: only its number is kept. */
export async function markDone(turnId: string): Promise<void> {
  await db.update(m).set({ doneAt: new Date(), text: "", audioId: null, reply: null }).where(eq(m.turnId, turnId));
}

/** What a restart left: answers half sent, and the chats with something nobody answered (a turn that was cut before it
 *  had an answer did nothing, so its messages wait again). */
export async function leftByRestart(before: Date): Promise<{ readonly replies: MessageRow[]; readonly chats: string[] }> {
  const replies = await db.select().from(m).where(and(isNull(m.doneAt), isNotNull(m.reply), lt(m.createdAt, before))).limit(200);
  const answering = replies.map((r) => r.turnId).filter((id): id is string => id !== null);
  const rest = and(isNull(m.doneAt), lt(m.createdAt, before), ...(answering.length ? [or(isNull(m.turnId), sql`${m.turnId} not in (${sql.join(answering.map((id) => sql`${id}`), sql`, `)})`)] : []));
  await db.update(m).set({ turnId: null }).where(rest);
  const chats = await db.selectDistinct({ id: m.chatId }).from(m).where(rest).limit(500);
  return { replies, chats: chats.map((r) => r.id) };
}
