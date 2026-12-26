// THE CHATS (spec local 2026-11-28-varios-chats-como-claude-code): Len's chats in a project and an agent's in its home,
// each with its own id like a Claude Code session. A chat whose owner names none (an old client, an email, a task from
// before) falls back to the last one a PERSON wrote in — never one only the server opened (Len Watch, ask_len, a code
// thread, the tool creator).
import { randomUUID } from "node:crypto";

import { and, desc, eq, isNotNull, isNull, or, sql, type AnyColumn, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentChats, type AgentChatRow } from "@/lib/db/schema";

import type { ChildState } from "./children/policy";

/** Whose chats: Len's of a project (`assistantId` null) or an agent's, in its home. */
export type ChatOwner = { projectId: string; assistantId: string | null };

export const CHAT_TITLE_MAX = 80;
export const CHAT_LIST_MAX = 100;

const ownerIs = (owner: ChatOwner) =>
  and(
    eq(agentChats.projectId, owner.projectId),
    owner.assistantId === null ? isNull(agentChats.assistantId) : eq(agentChats.assistantId, owner.assistantId),
    isNull(agentChats.deletedAt),
  );

const cap = (text: string) => text.trim().slice(0, CHAT_TITLE_MAX).trim();

export async function createChat(
  owner: ChatOwner,
  opts: { createdBy: string | null; title?: string; byPerson: boolean; scheduledTaskId?: string; parentChatId?: string; mode?: string | null; childState?: ChildState },
): Promise<AgentChatRow> {
  const now = new Date();
  const [row] = await db
    .insert(agentChats)
    .values({
      id: randomUUID(),
      projectId: owner.projectId,
      assistantId: owner.assistantId,
      title: opts.title ? cap(opts.title) : "",
      createdBy: opts.createdBy,
      createdAt: now,
      lastActiveAt: now,
      lastPersonAt: opts.byPerson ? now : null,
      ...(opts.scheduledTaskId ? { scheduledTaskId: opts.scheduledTaskId } : {}),
      ...(opts.parentChatId ? { parentChatId: opts.parentChatId } : {}),
      ...(opts.mode ? { mode: opts.mode } : {}),
      ...(opts.childState ? { childState: opts.childState } : {}),
    })
    .returning();
  return row!;
}

/** A chat that exists and is not deleted. */
export async function getChat(id: string): Promise<AgentChatRow | null> {
  const [row] = await db
    .select()
    .from(agentChats)
    .where(and(eq(agentChats.id, id), isNull(agentChats.deletedAt)))
    .limit(1);
  return row ?? null;
}

export async function listChats(owner: ChatOwner, limit = CHAT_LIST_MAX): Promise<AgentChatRow[]> {
  // A scheduled run's chat lives under its task (the clock), as Claude Code keeps a scheduled task's runs apart from
  // the sessions; once a person writes in it, it is their conversation and joins the list.
  return db
    .select()
    .from(agentChats)
    .where(and(ownerIs(owner), or(isNull(agentChats.scheduledTaskId), isNotNull(agentChats.lastPersonAt))))
    .orderBy(desc(agentChats.lastActiveAt))
    .limit(limit);
}

/** The chat a person wrote in last, or null — only reads (a page load must not create chats). */
export async function findFallbackChat(owner: ChatOwner): Promise<AgentChatRow | null> {
  const [row] = await db
    .select()
    .from(agentChats)
    .where(and(ownerIs(owner), sql`${agentChats.lastPersonAt} is not null`))
    .orderBy(desc(agentChats.lastPersonAt))
    .limit(1);
  return row ?? null;
}

/** The chat a person wrote in last; none → a new one (which is not a person's until they write in it). */
export async function fallbackChat(owner: ChatOwner, createdBy: string | null): Promise<AgentChatRow> {
  return (await findFallbackChat(owner)) ?? createChat(owner, { createdBy, byPerson: false });
}

/** The chat a request names, if it is that owner's and not deleted (null otherwise: the caller answers 404); a request
 *  that names none (an old client) gets the fallback chat. */
export async function resolveChat(owner: ChatOwner, conversationId: string | undefined, createdBy: string | null): Promise<AgentChatRow | null> {
  if (conversationId === undefined) return fallbackChat(owner, createdBy);
  const row = await getChat(conversationId);
  if (!row || row.projectId !== owner.projectId || row.assistantId !== owner.assistantId) return null;
  return row;
}

/** A turn started in it. `mode`: the one the person chose for it (null: Len), which the turns the server starts there
 *  keep; `working`: it is another chat's child (spec local 2026-12-24-chats-hijos). */
export async function touchChat(id: string, by: "person" | "server", o: { mode?: string | null; working?: boolean } = {}): Promise<void> {
  const now = new Date();
  await db
    .update(agentChats)
    .set({
      lastActiveAt: now,
      ...(by === "person" ? { lastPersonAt: now, childWakes: 0 } : {}),
      ...(o.mode !== undefined ? { mode: o.mode } : {}),
      ...(o.working ? { childState: "working" as const } : {}),
    })
    .where(eq(agentChats.id, id));
}

/** A person's own title; empty clears it and the generated one shows again. */
export async function renameChat(id: string, customTitle: string | null): Promise<void> {
  const title = customTitle == null ? "" : cap(customTitle);
  await db.update(agentChats).set({ customTitle: title === "" ? null : title }).where(eq(agentChats.id, id));
}

export async function setGeneratedTitle(id: string, title: string): Promise<void> {
  await db.update(agentChats).set({ title: cap(title) }).where(eq(agentChats.id, id));
}

/** Claims one try at a title, in one statement (Claude Code marks the attempt BEFORE it asks): true for the request
 *  that won it; false once the chat has a title, a person's own, or its three tries — or another request took it. */
export async function claimTitleAttempt(id: string, max = 3): Promise<boolean> {
  const rows = await db
    .update(agentChats)
    .set({ titleAttempts: sql`${agentChats.titleAttempts} + 1` })
    .where(
      and(
        eq(agentChats.id, id),
        eq(agentChats.title, ""),
        isNull(agentChats.customTitle),
        sql`${agentChats.titleAttempts} < ${max}`,
      ),
    )
    .returning({ id: agentChats.id });
  return rows.length > 0;
}

/** Gone from every list; its rows go with the retention. The chats it opened stay and move one step up. One statement:
 *  the move and the deletion happen together. */
export async function softDeleteChat(id: string): Promise<void> {
  await db
    .update(agentChats)
    .set({
      deletedAt: sql`case when ${agentChats.id} = ${id} then now() else ${agentChats.deletedAt} end`,
      parentChatId: sql`case when ${agentChats.id} = ${id} then ${agentChats.parentChatId} else (select p."parentChatId" from "agentChats" p where p."id" = ${id}) end`,
    })
    .where(or(eq(agentChats.id, id), eq(agentChats.parentChatId, id)));
}

/** What the list shows: a person's title, else the generated one, else the first thing written (as Claude Code's
 *  `firstPrompt`). */
export function displayTitle(row: Pick<AgentChatRow, "customTitle" | "title">, firstPrompt: string | null): string {
  if (row.customTitle) return row.customTitle;
  if (row.title) return row.title;
  return firstPrompt ? cap(firstPrompt) : "";
}

/** Who may read and write a chat: an agent's, only its person; Len's, whoever can read the project. */
export async function canUseChat(
  row: AgentChatRow,
  who: {
    personId: string;
    canReadProject: (projectId: string) => Promise<boolean>;
    assistantPersonId: (assistantId: string) => Promise<string | null>;
  },
): Promise<boolean> {
  if (row.assistantId !== null) return (await who.assistantPersonId(row.assistantId)) === who.personId;
  return who.canReadProject(row.projectId);
}

/** A row's chat is one of this agent's (any of them). For queries over `projectChatMessages.conversation`. */
export function inAgentChats(conversation: AnyColumn, assistantId: string): SQL {
  return sql`${conversation} in (select c."id" from "agentChats" c where c."assistantId" = ${assistantId})`;
}

/** A row's chat is one of Len's chats of this project. */
export function inLenChats(conversation: AnyColumn, projectId: string): SQL {
  return sql`${conversation} in (select c."id" from "agentChats" c where c."projectId" = ${projectId} and c."assistantId" is null)`;
}
