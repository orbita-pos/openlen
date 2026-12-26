// LEN'S SUBAGENTS IN POSTGRES (spec local 2026-11-01-subagentes-de-len, §4.7, table `subagentRuns`):
// a row per child, written when it starts, as it goes and when it ends. Its notice is marked delivered
// once, with compare-and-set, so a restart never hands it to Len twice. Since phase 2 a settled child can be
// reopened (`send_message` wakes it from its transcript): the same row runs again.
import "server-only";
import { and, asc, eq, getTableColumns, inArray, isNull, isNotNull, ne, or, sql } from "drizzle-orm";
import { lacksSources, withSourcesFromResults, type WebResult } from "@/lib/agent/web/sources-in-results";
import { db, schema } from "@/lib/db";
import type { StoredChatTurn } from "@/lib/projects/types";

import type { DeviceLaunch, DeviceOutcome } from "@/lib/agent/local-team/store";

import type { SubagentModel } from "./card";
import type { SubagentStatus, SubagentStopReason, WorktreeOutcome } from "./notice";

export type { SubagentStatus } from "./notice";

const t = schema.subagentRuns;

export interface SubagentRunRow {
  readonly id: string;
  readonly projectId: string;
  readonly chatRowId: string;
  readonly turnId: string;
  readonly personId: string;
  readonly preset: string;
  readonly description: string;
  readonly prompt: string;
  readonly status: SubagentStatus;
  readonly transcript: unknown;
  readonly actions: unknown[];
  readonly finalText: string | null;
  readonly diagnostic: string | null;
  readonly usage: unknown;
  readonly toolUses: number;
  readonly durationMs: number | null;
  readonly chargedCenticredits: number;
  readonly createdAt: Date;
  readonly settledAt: Date | null;
  readonly noticeDeliveredAt: Date | null;
  /** Forked from Len's conversation (`subagent_fork`). */
  readonly forked: boolean;
  /** Started while Len was in plan mode: read-only for good. */
  readonly planMode: boolean;
  /** Phase 4: an isolated child's copy, branch and base, and how the copy came back. */
  readonly worktreeCopyId: string | null;
  readonly worktreeBranch: string | null;
  readonly worktreeBase: string | null;
  readonly worktreeOutcome: WorktreeOutcome | null;
  /** The ones on the person's computer (lib/agent/local-team). */
  readonly executor: "server" | "device";
  readonly deviceId: string | null;
  readonly offeredAt: Date | null;
  readonly claimedAt: Date | null;
  readonly heartbeatAt: Date | null;
  readonly stopRequested: boolean;
  readonly needsOk: boolean;
  readonly launch: DeviceLaunch | null;
  readonly outcome: DeviceOutcome | null;
  /** It runs in Len Spark; null, in the mode of its Len. */
  readonly model: SubagentModel | null;
}

export type NewSubagentRun = Pick<SubagentRunRow, "id" | "projectId" | "chatRowId" | "turnId" | "personId" | "preset" | "description" | "prompt" | "forked" | "planMode"> & { readonly model?: SubagentModel };

/** What Len's list of his children needs of each (`list_agents`, `interrupt_agent`). */
export type ConversationRun = Pick<SubagentRunRow, "id" | "description" | "preset" | "status" | "executor">;

/** A card's run: all but what only a wake reads (its transcript, which holds a fork's whole inherited conversation,
 *  and its task) and the usage. The task, only of the ones done on the person's own computer: their card shows it. */
export type CardRun = Omit<SubagentRunRow, "transcript" | "prompt" | "usage"> & { readonly prompt: string | null };
const { transcript: _transcript, prompt: _prompt, usage: _usage, ...COLUMNS } = getTableColumns(t);
const CARD_COLUMNS = { ...COLUMNS, prompt: sql<string | null>`case when ${t.executor} = 'device' then ${t.prompt} end` };

export interface SettledRun {
  readonly status: SubagentStopReason;
  readonly finalText: string;
  readonly diagnostic: string | null;
  readonly transcript: unknown;
  readonly actions: unknown[];
  readonly usage: unknown;
  readonly toolUses: number;
  readonly durationMs: number;
  readonly chargedCenticredits: number;
}

export async function createRun(r: NewSubagentRun): Promise<void> {
  await db.insert(t).values({ ...r, status: "running" });
}

export async function saveProgress(id: string, p: { transcript: unknown; actions: unknown[]; toolUses: number; durationMs: number }): Promise<void> {
  await db
    .update(t)
    .set({ transcript: p.transcript, actions: p.actions, toolUses: p.toolUses, durationMs: p.durationMs })
    .where(and(eq(t.id, id), eq(t.status, "running")));
}

export async function settleRun(id: string, s: SettledRun): Promise<void> {
  await db
    .update(t)
    .set({ ...s, settledAt: new Date() })
    .where(eq(t.id, id));
}

/** An isolated child's copy (phase 4), recorded before it starts working in it. */
export async function setWorktree(id: string, w: { copyId: string; branch: string; base: string }): Promise<void> {
  await db.update(t).set({ worktreeCopyId: w.copyId, worktreeBranch: w.branch, worktreeBase: w.base, worktreeOutcome: null }).where(eq(t.id, id));
}

export async function setWorktreeOutcome(id: string, o: WorktreeOutcome): Promise<void> {
  await db.update(t).set({ worktreeOutcome: o }).where(eq(t.id, id));
}

/** True only for the call that marked it: the notice goes once. A run that runs again (woken) is not marked by an
 *  earlier settlement's notice: its next settlement is the one still owed. */
export async function markNoticeDelivered(id: string): Promise<boolean> {
  const marked = await db
    .update(t)
    .set({ noticeDeliveredAt: new Date() })
    .where(and(eq(t.id, id), isNull(t.noticeDeliveredAt), ne(t.status, "running")))
    .returning({ id: t.id });
  return marked.length > 0;
}

type Step = NonNullable<StoredChatTurn["actions"]>[number];

/** The settled runs saved before their steps carried the pages they looked at, with those pages read from their
 *  transcripts. If it fails, they go without logos, as before. */
async function withOldSources(runs: CardRun[]): Promise<CardRun[]> {
  // The steps' shape is the one `run.ts` saves.
  const stepsOf = (r: CardRun) => r.actions as Step[];
  const old = runs.filter((r) => r.status !== "running" && stepsOf(r).some(lacksSources)).map((r) => r.id);
  if (old.length === 0) return runs;
  try {
    const rows = await db
      .select({
        id: t.id,
        results: sql<WebResult[] | null>`(
          select jsonb_agg(jsonb_build_object('name', x.r->>'name', 'text', left(x.r->'response'->>'tool_result', 12000)) order by x.n desc)
          from jsonb_path_query(${t.transcript}, '$[*].functionResponses[*] ? (@.name == "web_search" || @.name == "web_fetch")') with ordinality as x(r, n)
          where x.r->'response'->>'tool_result' is not null)`,
      })
      .from(t)
      .where(inArray(t.id, old));
    const results = new Map(rows.map((r) => [r.id, r.results]));
    return runs.map((r) => {
      const found = results.get(r.id);
      // Paired from the last one back: a fork's transcript opens with Len's own searches, and a summary drops the first.
      return found ? { ...r, actions: withSourcesFromResults([...stepsOf(r)].reverse(), found).reverse() } : r;
    });
  } catch (err) {
    console.warn("[subagents] could not read the pages of older runs", err);
    return runs;
  }
}

export async function runsOfRow(projectId: string, chatRowId: string): Promise<CardRun[]> {
  return withOldSources((await db.select(CARD_COLUMNS).from(t).where(and(eq(t.projectId, projectId), eq(t.chatRowId, chatRowId))).orderBy(asc(t.createdAt), asc(t.id))) as CardRun[]);
}

/** The runs a later turn woke (`send_message`): they hang from the row that launched them. Oldest first. */
export async function runsByIds(projectId: string, ids: readonly string[]): Promise<CardRun[]> {
  if (ids.length === 0) return [];
  return withOldSources((await db.select(CARD_COLUMNS).from(t).where(and(eq(t.projectId, projectId), inArray(t.id, [...ids]))).orderBy(asc(t.createdAt), asc(t.id))) as CardRun[]);
}

export async function runById(id: string): Promise<SubagentRunRow | null> {
  const [r] = await db.select().from(t).where(eq(t.id, id)).limit(1);
  return (r as SubagentRunRow | undefined) ?? null;
}

/** A settled run runs again (`send_message` woke it), as whoever woke it — their ■ stops it now: true only for the
 *  call that reopened it. */
export async function reopenRun(id: string, personId: string): Promise<boolean> {
  const reopened = await db
    .update(t)
    .set({ status: "running", settledAt: null, noticeDeliveredAt: null, personId })
    .where(and(eq(t.id, id), ne(t.status, "running")))
    .returning({ id: t.id });
  return reopened.length > 0;
}

/** The chat (an `agentChats` id) the row `chatRowId` is in: a turn's children are those of its own chat (spec local
 *  2026-11-28-varios-chats-como-claude-code). */
function sameChatAs(chatRowId: string) {
  const m = schema.projectChatMessages;
  return sql`${m.conversation} = (select c."conversation" from "projectChatMessages" c where c."id" = ${chatRowId})`;
}

/** Len's children: the runs launched from rows of the chat the turn's row `chatRowId` is in, oldest first. */
export async function runsOfCurrentConversation(projectId: string, chatRowId: string): Promise<ConversationRun[]> {
  const m = schema.projectChatMessages;
  return (await db
    .select({ id: t.id, description: t.description, preset: t.preset, status: t.status, executor: t.executor })
    .from(t)
    .innerJoin(m, eq(m.id, t.chatRowId))
    .where(and(eq(t.projectId, projectId), sameChatAs(chatRowId)))
    .orderBy(asc(t.createdAt), asc(t.id))) as ConversationRun[];
}

/** One of Len's children, whole (a wake reads its transcript); null when it is not one of the chat of `chatRowId`. */
export async function runOfCurrentConversation(projectId: string, chatRowId: string, id: string): Promise<SubagentRunRow | null> {
  const m = schema.projectChatMessages;
  const [r] = await db
    .select(getTableColumns(t))
    .from(t)
    .innerJoin(m, eq(m.id, t.chatRowId))
    .where(and(eq(t.projectId, projectId), eq(t.id, id), sameChatAs(chatRowId)))
    .limit(1);
  return (r as SubagentRunRow | undefined) ?? null;
}

/** What a previous process left running (boot). */
export async function runningRuns(): Promise<SubagentRunRow[]> {
  return (await db.select().from(t).where(eq(t.status, "running")).orderBy(asc(t.createdAt), asc(t.id))) as SubagentRunRow[];
}

/** Resource recovery is independent of whether an archived conversation still owes a notice. */
export async function unfinishedWorktreeRuns(): Promise<SubagentRunRow[]> {
  return await db.select().from(t).where(and(isNotNull(t.worktreeCopyId), or(isNull(t.worktreeOutcome), sql`${t.worktreeOutcome}->>'copyId' is not null`))) as SubagentRunRow[];
}

/** Settled runs whose notice never reached Len: a project's, or every project's (the boot cleanup). Only those of a
 *  chat that still exists: a deleted chat's children are nobody's any more. */
export async function undeliveredSettledRuns(projectId?: string): Promise<SubagentRunRow[]> {
  const m = schema.projectChatMessages;
  return (await db
    .select(getTableColumns(t))
    .from(t)
    .innerJoin(m, eq(m.id, t.chatRowId))
    .where(and(...(projectId === undefined ? [] : [eq(t.projectId, projectId)]), ne(t.status, "running"), isNull(t.noticeDeliveredAt), sql`exists (select 1 from "agentChats" a where a."id" = ${m.conversation} and a."deletedAt" is null)`))
    .orderBy(asc(t.settledAt), asc(t.id))) as SubagentRunRow[];
}
