// THE BOTS AND WHAT IS WRITTEN TO THEM (`assistantTelegram`, `assistantTelegramMessages`). Plain queries: the token leaves
// here encrypted, as it is kept.
import "server-only";

import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";

import type { PendingPair } from "./gate";
import type { InboundMessage } from "./inbound";

const b = schema.assistantTelegram;
const m = schema.assistantTelegramMessages;

export type BotRow = typeof b.$inferSelect;
export type MessageRow = typeof m.$inferSelect;

/** Answered messages stay this long, empty, only so that Telegram sending one again starts nothing. */
const KEEP_DONE_MS = 7 * 24 * 3_600_000;

export async function botOfAssistant(assistantId: string): Promise<BotRow | null> {
  const [row] = await db.select().from(b).where(eq(b.assistantId, assistantId)).limit(1);
  return row ?? null;
}

export async function botByHook(hookKey: string): Promise<BotRow | null> {
  const [row] = await db.select().from(b).where(eq(b.hookKey, hookKey)).limit(1);
  return row ?? null;
}

/** Whether that bot already answers for ANOTHER assistant, anybody's. */
export async function botServesAnother(botId: string, assistantId: string): Promise<boolean> {
  const [row] = await db.select({ id: b.assistantId }).from(b).where(and(eq(b.botId, botId), ne(b.assistantId, assistantId))).limit(1);
  return row !== undefined;
}

/** The assistant's bot, replacing the one it had (whose messages go with it). */
export async function saveBot(row: Pick<BotRow, "assistantId" | "botId" | "botUsername" | "token" | "hookKey" | "hookSecretHash" | "locale">): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(b).where(eq(b.assistantId, row.assistantId));
    await tx.insert(b).values(row);
  });
}

/** Only that connection: a newer one stays. */
export async function deleteBot(assistantId: string, hookKey: string): Promise<void> {
  await db.delete(b).where(and(eq(b.assistantId, assistantId), eq(b.hookKey, hookKey)));
}

export async function savePending(hookKey: string, pending: PendingPair[]): Promise<void> {
  await db.update(b).set({ pending }).where(and(eq(b.hookKey, hookKey), isNull(b.allowedId)));
}

/** The bot is that person's from now on; false when somebody already was. */
export async function allowPerson(hookKey: string, person: { id: string; name: string }): Promise<boolean> {
  const rows = await db
    .update(b)
    .set({ allowedId: person.id, allowedName: person.name, pending: [] })
    .where(and(eq(b.hookKey, hookKey), isNull(b.allowedId)))
    .returning({ id: b.assistantId });
  return rows.length > 0;
}

/** False when it was already written down: Telegram sends again what it isn't sure arrived. */
export async function recordMessage(assistantId: string, msg: InboundMessage, now: Date = new Date()): Promise<boolean> {
  await db.delete(m).where(and(eq(m.assistantId, assistantId), lt(m.doneAt, new Date(now.getTime() - KEEP_DONE_MS))));
  const rows = await db
    .insert(m)
    .values({ assistantId, updateId: msg.updateId, chatId: msg.chatId, text: msg.text, file: msg.file })
    .onConflictDoNothing()
    .returning({ id: m.id });
  return rows.length > 0;
}

/** What no turn has taken yet, in the order it was written. */
export async function waitingMessages(assistantId: string): Promise<MessageRow[]> {
  return db
    .select()
    .from(m)
    .where(and(eq(m.assistantId, assistantId), isNull(m.turnId), isNull(m.doneAt)))
    .orderBy(asc(m.updateId))
    .limit(50);
}

/** The turn's: its id is the first message's. */
export async function takeMessages(ids: readonly string[], turnId: string): Promise<void> {
  await db.update(m).set({ turnId }).where(inArray(m.id, [...ids]));
}

export async function saveReply(turnId: string, reply: string): Promise<void> {
  await db.update(m).set({ reply }).where(eq(m.id, turnId));
}

export async function countSentPart(turnId: string): Promise<void> {
  await db.update(m).set({ sentParts: sql`${m.sentParts} + 1` }).where(eq(m.id, turnId));
}

/** Answered: only its number is kept. */
export async function markDone(turnId: string): Promise<void> {
  await db.update(m).set({ doneAt: new Date(), text: "", file: null, reply: null }).where(eq(m.turnId, turnId));
}

/** What a restart left: the first message of each turn that began and wasn't answered, and the assistants somebody wrote
 *  to without a turn taking it. */
export async function leftByRestart(before: Date): Promise<{ readonly turns: MessageRow[]; readonly waiting: string[] }> {
  const turns = await db
    .select()
    .from(m)
    .where(and(isNull(m.doneAt), isNotNull(m.turnId), eq(m.id, m.turnId), lt(m.createdAt, before)))
    .limit(200);
  const waiting = await db
    .selectDistinct({ id: m.assistantId })
    .from(m)
    .where(and(isNull(m.doneAt), isNull(m.turnId), lt(m.createdAt, before)))
    .limit(200);
  return { turns, waiting: waiting.map((r) => r.id) };
}
