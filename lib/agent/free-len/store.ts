// What the free Len has spent: one row per person and one per UTC day. Apart from `users.credits` and from the ledger,
// which it never moves; the ledger keeps its own row of each cost, charged 0. SQL in scripts/free-len-migrate-sql.ts.
import { eq, inArray, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";

import { FREE_WEEK_MS, FREE_WINDOW_MS } from "./policy";
import { NO_USAGE, type FreeUsage } from "./window";

const T = schema.freeLenUsage;
const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

export async function readUsage(personId: string): Promise<FreeUsage> {
  const [row] = await db.select().from(T).where(eq(T.userId, personId)).limit(1);
  return row ?? NO_USAGE;
}

export async function readDay(now: Date): Promise<number> {
  const [row] = await db.select({ spent: schema.freeLenDays.microUsd }).from(schema.freeLenDays).where(eq(schema.freeLenDays.day, dayOf(now))).limit(1);
  return row?.spent ?? 0;
}

/** Adds to both clocks in one statement, starting again the one that ran out. With 0 it only starts them. */
export async function addUsage(personId: string, microUsd: number, now: Date, runningTurnId?: string): Promise<void> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const over = (column: typeof T.windowStartedAt | typeof T.weekStartedAt, ms: number) => sql`${column} <= ${new Date(now.getTime() - ms).toISOString()}::timestamptz`;
  await db
    .insert(T)
    .values({ userId: personId, windowStartedAt: now, windowMicroUsd: microUsd, weekStartedAt: now, weekMicroUsd: microUsd, runningTurnId: runningTurnId ?? null })
    .onConflictDoUpdate({
      target: T.userId,
      set: {
        windowStartedAt: sql`CASE WHEN ${over(T.windowStartedAt, FREE_WINDOW_MS)} THEN ${at} ELSE ${T.windowStartedAt} END`,
        windowMicroUsd: sql`CASE WHEN ${over(T.windowStartedAt, FREE_WINDOW_MS)} THEN 0 ELSE ${T.windowMicroUsd} END + ${microUsd}::bigint`,
        weekStartedAt: sql`CASE WHEN ${over(T.weekStartedAt, FREE_WEEK_MS)} THEN ${at} ELSE ${T.weekStartedAt} END`,
        weekMicroUsd: sql`CASE WHEN ${over(T.weekStartedAt, FREE_WEEK_MS)} THEN 0 ELSE ${T.weekMicroUsd} END + ${microUsd}::bigint`,
        ...(runningTurnId ? { runningTurnId } : {}),
      },
    });
}

export async function addToDay(microUsd: number, now: Date): Promise<void> {
  if (microUsd <= 0) return;
  const D = schema.freeLenDays;
  await db
    .insert(D)
    .values({ day: dayOf(now), microUsd })
    .onConflictDoUpdate({ target: D.day, set: { microUsd: sql`${D.microUsd} + ${microUsd}::bigint` } });
}

/** Whose free turn each of these is. The mark stays after the turn: at boot it says who a dead turn's box was for. */
export async function peopleOfFreeTurns(turnIds: readonly string[]): Promise<Map<string, string>> {
  if (turnIds.length === 0) return new Map();
  const rows = await db.select({ userId: T.userId, turnId: T.runningTurnId }).from(T).where(inArray(T.runningTurnId, [...turnIds]));
  return new Map(rows.flatMap((r) => (r.turnId ? [[r.turnId, r.userId] as const] : [])));
}

/** An address someone answers for: confirmed by its link, or a sign-in with Google, which has no password here. */
export async function hasProvenEmail(personId: string): Promise<boolean> {
  const U = schema.users;
  const [row] = await db.select({ ok: sql<boolean>`(${U.emailVerified} IS NOT NULL OR ${U.passwordHash} IS NULL)` }).from(U).where(eq(U.id, personId)).limit(1);
  return row?.ok === true;
}
