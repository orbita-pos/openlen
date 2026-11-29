// THE BACKFILL OF TODAY'S CHATS (spec local 2026-11-28-varios-chats-como-claude-code, «Migración»): every chat that
// exists becomes a `agentChats` row and its rows carry the session's id — Len's current chat (NULL) a new session,
// each archived uuid a session with THAT id (nothing that names it changes), each `assistant:<id>` a new session of
// that agent. Team rows (`tipo = "persona"`) move with the chat they sit in, so what the model sees of each chat stays
// byte for byte the same. Idempotent: a second run creates nothing for migrated rows and sweeps rows written later
// with no chat (an old tab during the deploy) into the project's fallback chat.
import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";

const ASSISTANT_PREFIX = "assistant:";

type Rows<T> = { rows: T[] } | T[];
function rowsOf<T>(r: Rows<T>): T[] {
  return Array.isArray(r) ? r : r.rows;
}

/** A person typed it: no server origin. */
const BY_PERSON = sql`"origen" is null`;
// `projectChatMessages.createdAt` is a timestamp WITHOUT zone holding UTC (Drizzle writes ISO); `at time zone 'UTC'`
// makes it the instant, whatever the server's zone.

export async function backfillAgentChats(): Promise<{ created: number; rowsMoved: number }> {
  const projects = rowsOf<{ projectId: string }>(
    (await db.execute(sql`
      select distinct m."projectId" from "projectChatMessages" m
      where m."conversation" is null
         or m."conversation" like ${ASSISTANT_PREFIX + "%"}
         or not exists (select 1 from "agentChats" s where s."id" = m."conversation")`)) as Rows<{ projectId: string }>,
  );
  let created = 0;
  let rowsMoved = 0;
  for (const { projectId } of projects) {
    const r = await db.transaction(async (tx) => backfillProject(tx as unknown as typeof db, projectId));
    created += r.created;
    rowsMoved += r.rowsMoved;
  }
  return { created, rowsMoved };
}

async function backfillProject(tx: typeof db, projectId: string): Promise<{ created: number; rowsMoved: number }> {
  let created = 0;
  let rowsMoved = 0;
  const hadLenSessions =
    rowsOf<{ n: number }>(
      (await tx.execute(
        sql`select count(*)::int as n from "agentChats" where "projectId" = ${projectId} and "assistantId" is null`,
      )) as Rows<{ n: number }>,
    )[0]!.n > 0;

  // Archived uuids: a session with the same id.
  const archived = rowsOf<{ id: string }>(
    (await tx.execute(sql`
      insert into "agentChats" ("id", "projectId", "assistantId", "createdAt", "lastActiveAt", "lastPersonAt")
      select m."conversation", ${projectId}, null, min(m."createdAt") at time zone 'UTC', max(m."createdAt") at time zone 'UTC', max(m."createdAt") filter (where ${BY_PERSON}) at time zone 'UTC'
      from "projectChatMessages" m
      where m."projectId" = ${projectId} and m."conversation" is not null and m."conversation" not like ${ASSISTANT_PREFIX + "%"}
        and not exists (select 1 from "agentChats" s where s."id" = m."conversation")
      group by m."conversation"
      returning "id"`)) as Rows<{ id: string }>,
  );
  created += archived.length;

  // Each agent's only chat: a new session of that agent.
  const agentKeys = rowsOf<{ key: string }>(
    (await tx.execute(sql`
      select distinct "conversation" as key from "projectChatMessages"
      where "projectId" = ${projectId} and "conversation" like ${ASSISTANT_PREFIX + "%"}`)) as Rows<{ key: string }>,
  );
  for (const { key } of agentKeys) {
    const assistantId = key.slice(ASSISTANT_PREFIX.length);
    // Rows the old process wrote after a first run (until the swap) join her chat, never a new one (final review I7).
    const hers = rowsOf<{ id: string }>(
      (await tx.execute(sql`
        select "id" from "agentChats"
        where "projectId" = ${projectId} and "assistantId" = ${assistantId} and "deletedAt" is null
        order by "lastPersonAt" desc nulls last, "lastActiveAt" desc
        limit 1`)) as Rows<{ id: string }>,
    )[0]?.id;
    if (hers) {
      await tx.execute(sql`
        update "agentChats" s set
          "lastActiveAt" = greatest(s."lastActiveAt", (select max("createdAt") at time zone 'UTC' from "projectChatMessages" where "projectId" = ${projectId} and "conversation" = ${key})),
          "lastPersonAt" = greatest(s."lastPersonAt", (select max("createdAt") at time zone 'UTC' from "projectChatMessages" where "projectId" = ${projectId} and "conversation" = ${key} and ${BY_PERSON}))
        where s."id" = ${hers}`);
      rowsMoved += await moveRows(tx, hers, projectId, sql`"conversation" = ${key}`);
      continue;
    }
    const id = randomUUID();
    await insertFromRows(tx, id, projectId, assistantId, sql`"conversation" = ${key}`);
    rowsMoved += await moveRows(tx, id, projectId, sql`"conversation" = ${key}`);
    created += 1;
  }

  // Len's rows with no chat: today's current chat on the first run, the fallback chat on a later one.
  const loose = rowsOf<{ n: number }>(
    (await tx.execute(
      sql`select count(*)::int as n from "projectChatMessages" where "projectId" = ${projectId} and "conversation" is null`,
    )) as Rows<{ n: number }>,
  )[0]!.n;
  if (loose > 0) {
    const fallback = hadLenSessions
      ? rowsOf<{ id: string }>(
          (await tx.execute(sql`
            select "id" from "agentChats"
            where "projectId" = ${projectId} and "assistantId" is null and "deletedAt" is null and "lastPersonAt" is not null
            order by "lastPersonAt" desc
            limit 1`)) as Rows<{ id: string }>,
        )[0]?.id
      : undefined;
    if (fallback) {
      await tx.execute(sql`
        update "agentChats" s set
          "lastActiveAt" = greatest(s."lastActiveAt", (select max("createdAt") at time zone 'UTC' from "projectChatMessages" where "projectId" = ${projectId} and "conversation" is null)),
          "lastPersonAt" = greatest(s."lastPersonAt", (select max("createdAt") at time zone 'UTC' from "projectChatMessages" where "projectId" = ${projectId} and "conversation" is null and ${BY_PERSON}))
        where s."id" = ${fallback}`);
      rowsMoved += await moveRows(tx, fallback, projectId, sql`"conversation" is null`);
    } else {
      // The chat that was open when chats got ids (or a person's rows with no chat to join): it opens by default, as
      // Claude Code's `--continue` opens the most recent conversation — a person's chat even if only the server wrote.
      const id = randomUUID();
      await insertFromRows(tx, id, projectId, null, sql`"conversation" is null`, { openChat: true });
      rowsMoved += await moveRows(tx, id, projectId, sql`"conversation" is null`);
      created += 1;
    }
  }
  return { created, rowsMoved };
}

async function insertFromRows(
  tx: typeof db,
  id: string,
  projectId: string,
  assistantId: string | null,
  where: ReturnType<typeof sql>,
  o: { readonly openChat?: boolean } = {},
) {
  const lastPerson = o.openChat
    ? sql`coalesce(max("createdAt") filter (where ${BY_PERSON}), max("createdAt")) at time zone 'UTC'`
    : sql`max("createdAt") filter (where ${BY_PERSON}) at time zone 'UTC'`;
  await tx.execute(sql`
    insert into "agentChats" ("id", "projectId", "assistantId", "createdAt", "lastActiveAt", "lastPersonAt")
    select ${id}, ${projectId}, ${assistantId}, min("createdAt") at time zone 'UTC', max("createdAt") at time zone 'UTC', ${lastPerson}
    from "projectChatMessages" where "projectId" = ${projectId} and ${where}`);
}

async function moveRows(tx: typeof db, id: string, projectId: string, where: ReturnType<typeof sql>): Promise<number> {
  const moved = rowsOf<{ id: string }>(
    (await tx.execute(
      sql`update "projectChatMessages" set "conversation" = ${id} where "projectId" = ${projectId} and ${where} returning "id"`,
    )) as Rows<{ id: string }>,
  );
  return moved.length;
}
