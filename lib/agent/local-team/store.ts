// WHAT LEN GIVES TO THE PERSON'S COMPUTER, IN POSTGRES (spec local 2026-12-22-equipo-de-len-desktop-design, §4 and §6):
// rows of `subagentRuns` with `executor: "device"`. No model of this server works on them: the window of the person's
// computer takes one, says how it goes and gives it back. Every step is one conditional UPDATE, so a repeated or late
// request changes nothing.
import "server-only";
import { and, asc, eq, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";

import type { Message } from "@/lib/ai-gateway";
import type { NewSubagentRun, SubagentRunRow } from "@/lib/agent/subagents/store";
import { db, schema } from "@/lib/db";

import type { TurnTeam } from "./enabled";
import { carriesForeignText, isForeignCall } from "./foreign-text";

const t = schema.subagentRuns;

/** How to go on with Len when it ends: the launching turn's own. */
export interface DeviceLaunch {
  readonly team: TurnTeam;
  readonly conversationId: string;
  readonly mode?: string;
  readonly effort: string | null;
  readonly locale: string;
  readonly timeZone: string;
}

export interface DeviceOutcome {
  /** Files it changed. */
  readonly files: string[];
  /** What the person didn't let it do. */
  readonly refused: string[];
  /** It went out to the internet: what it says may be a stranger's words. */
  readonly fetched: boolean;
}

export interface DeviceStep {
  readonly tool: "device_step";
  readonly status: "running" | "done" | "error";
  readonly summary: string;
}

export interface PendingRun {
  readonly id: string;
  readonly projectId: string;
  readonly preset: string;
  readonly description: string;
  readonly prompt: string;
  readonly needsOk: boolean;
}

export const COMPUTER_GONE = "Interrupted: the person's computer stopped answering.";
export const NOT_CLAIMED = "The computer didn't answer.";
export const NOT_APPROVED = "The person didn't approve this task.";
export const TURNED_OFF = "Interrupted: Len's team was turned off in OpenLen.";
export const STOPPED = "The person stopped it.";

const CLAIM_MS = 60_000;
const BEAT_MS = 2 * 60_000;
const APPROVE_MS = 30 * 60_000;
export const RESULT_MAX = 30_000;

/** Its beginning and its end, where what matters usually is. */
export function fitResult(text: string): string {
  if (text.length <= RESULT_MAX) return text;
  const cut = "\n\n[… the middle was left out …]\n\n";
  const half = Math.floor((RESULT_MAX - cut.length) / 2);
  // An emoji cut in two becomes the mark for an unknown character: Postgres refuses the half.
  return Buffer.from(text.slice(0, half) + cut + text.slice(-half), "utf8").toString("utf8");
}

/** Its chat still exists. */
const inALivingChat = sql`exists (
  select 1 from "projectChatMessages" m join "agentChats" a on a."id" = m."conversation"
  where m."id" = ${t.chatRowId} and a."deletedAt" is null)`;
const isDevice = eq(t.executor, "device");
const isRunning = eq(t.status, "running");
const theirs = (id: string, personId: string, deviceId: string) => and(eq(t.id, id), isDevice, eq(t.personId, personId), eq(t.deviceId, deviceId));
/** Given up for lost, and Len hasn't been told yet: the computer is back. */
const lostButUntold = and(eq(t.status, "aborted"), eq(t.diagnostic, COMPUTER_GONE), isNull(t.noticeDeliveredAt));
const sinceCreated = (now: Date) => sql<number>`greatest(0, floor(extract(epoch from (${now.toISOString()}::timestamptz - ${t.createdAt})) * 1000))::int`;

export async function createDeviceRun(r: NewSubagentRun & { deviceId: string; needsOk: boolean; launch: DeviceLaunch }): Promise<void> {
  await db.insert(t).values({ ...r, status: "running", executor: "device", offeredAt: r.needsOk ? null : new Date() });
}

/** How many tasks the person's message has started, in Len's turns that follow it too. */
export async function countForAsk(projectId: string, askRowId: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(t).where(and(eq(t.projectId, projectId), isDevice, sql`${t.launch}->'team'->>'askRowId' = ${askRowId}`));
  return r?.n ?? 0;
}

/** Whether that computer has one already, of any project: it works on one at a time. */
export async function hasRunningDeviceRun(deviceId: string): Promise<boolean> {
  const rows = await db.select({ id: t.id }).from(t).where(and(eq(t.deviceId, deviceId), isDevice, isRunning)).limit(1);
  return rows.length > 0;
}

/** What waits for that computer: to be taken, or for the person's yes. */
export async function pendingFor(personId: string, deviceId: string): Promise<PendingRun[]> {
  return db
    .select({ id: t.id, projectId: t.projectId, preset: t.preset, description: t.description, prompt: t.prompt, needsOk: t.needsOk })
    .from(t)
    .where(and(isDevice, isRunning, eq(t.personId, personId), eq(t.deviceId, deviceId), isNull(t.claimedAt), inALivingChat))
    .orderBy(asc(t.createdAt), asc(t.id));
}

async function changed(set: Partial<typeof t.$inferInsert>, where: SQL | undefined): Promise<boolean> {
  return (await db.update(t).set(set).where(where).returning({ id: t.id })).length > 0;
}

export function allowRun(id: string, personId: string, deviceId: string): Promise<boolean> {
  return changed({ needsOk: false, offeredAt: new Date() }, and(theirs(id, personId, deviceId), isRunning, eq(t.needsOk, true)));
}

/** True only for the call that took it. `again`: that computer asked before and never heard the answer; it can still
 *  take it while it hasn't begun. */
export function claimRun(id: string, personId: string, deviceId: string, again = false): Promise<boolean> {
  return changed({ claimedAt: new Date() }, and(theirs(id, personId, deviceId), isRunning, eq(t.needsOk, false), isNull(again ? t.heartbeatAt : t.claimedAt), inALivingChat));
}

/** It goes on. `gone`: it isn't theirs, it is over, or its chat or project was deleted. */
export async function beat(id: string, personId: string, deviceId: string, steps: readonly DeviceStep[]): Promise<"ok" | "stop" | "gone"> {
  const rows = await db
    .update(t)
    .set({ status: "running", settledAt: null, diagnostic: null, heartbeatAt: new Date(), actions: [...steps], toolUses: finished(steps) })
    .where(and(theirs(id, personId, deviceId), isNotNull(t.claimedAt), or(isRunning, lostButUntold), inALivingChat))
    .returning({ stop: t.stopRequested });
  return rows.length === 0 ? "gone" : rows[0]!.stop ? "stop" : "ok";
}
const finished = (steps: readonly DeviceStep[]) => steps.filter((s) => s.status !== "running").length;

/** The row, only for the call that ended it. */
export async function finishRun(
  id: string,
  personId: string,
  deviceId: string,
  r: { status: "completed" | "aborted" | "error"; text: string; diagnostic: string | null; steps: readonly DeviceStep[]; outcome: DeviceOutcome },
): Promise<SubagentRunRow | null> {
  const now = new Date();
  const [row] = await db
    .update(t)
    .set({ status: r.status, finalText: fitResult(r.text), diagnostic: r.diagnostic, actions: [...r.steps], toolUses: finished(r.steps), outcome: r.outcome, settledAt: now, durationMs: sinceCreated(now) })
    .where(and(theirs(id, personId, deviceId), isNotNull(t.claimedAt), or(isRunning, lostButUntold)))
    .returning();
  return (row as SubagentRunRow | undefined) ?? null;
}

const ended = (diagnostic: string, now: Date) => ({ status: "aborted" as const, diagnostic, finalText: "", settledAt: now, durationMs: sinceCreated(now) });

/** One nobody took ends here; one that works is asked to stop, and its computer says how it ended. */
export async function requestStop(id: string): Promise<"stopped" | "asked" | "no"> {
  const its = and(eq(t.id, id), isDevice, isRunning);
  const stopped = await db.update(t).set(ended(STOPPED, new Date())).where(and(its, isNull(t.claimedAt))).returning({ id: t.id });
  if (stopped.length > 0) return "stopped";
  return (await changed({ stopRequested: true }, its)) ? "asked" : "no";
}

/** With the team off on this server no computer can answer: every one that was left ends; how many. */
export async function closeAll(): Promise<number> {
  return (await db.update(t).set(ended(TURNED_OFF, new Date())).where(and(isDevice, isRunning)).returning({ id: t.id })).length;
}

/** Closes the ones nobody answers for; how many. Len isn't woken: he hears with the next message. */
export async function expireRuns(now: Date): Promise<number> {
  const before = (ms: number) => new Date(now.getTime() - ms);
  const waiting = and(isDevice, isRunning, isNull(t.claimedAt));
  const each: [string, SQL | undefined][] = [
    [NOT_CLAIMED, and(waiting, lt(t.offeredAt, before(CLAIM_MS)))],
    [NOT_APPROVED, and(waiting, eq(t.needsOk, true), lt(t.createdAt, before(APPROVE_MS)))],
    [COMPUTER_GONE, and(isDevice, isRunning, isNotNull(t.claimedAt), sql`coalesce(${t.heartbeatAt}, ${t.claimedAt}) < ${before(BEAT_MS).toISOString()}::timestamptz`)],
  ];
  let n = 0;
  for (const [why, where] of each) n += (await db.update(t).set(ended(why, now)).where(where).returning({ id: t.id })).length;
  return n;
}

/** The ones of that chat that are over and Len hasn't heard of. */
export async function undeliveredOfChat(projectId: string, conversationId: string): Promise<SubagentRunRow[]> {
  return (await db
    .select()
    .from(t)
    .where(and(eq(t.projectId, projectId), isDevice, sql`${t.status} <> 'running'`, isNull(t.noticeDeliveredAt), sql`${t.launch}->>'conversationId' = ${conversationId}`))
    .orderBy(asc(t.settledAt), asc(t.id))) as SubagentRunRow[];
}

/** The turns the server started with what others wrote: an agent that talks with visitors, a form, another chat. */
const BROUGHT_BY_OTHERS = new Set(["event_task", "assistant", "len-message", "chat-peer", "len_watch"]);

type Kept = { mensajes?: Message[] } | Message[] | null;
const messagesOf = (v: unknown): Message[] => {
  const kept = v as Kept;
  return Array.isArray(kept) ? kept : (kept?.mensajes ?? []);
};
const foreignSteps = (v: unknown) =>
  Array.isArray(v) && v.some((a: { tool?: unknown; summary?: unknown }) => isForeignCall(String(a?.tool ?? ""), { command: a?.summary, file_path: a?.summary }, ""));

/** Whether Len, or any of his children, has read strangers' words in that chat (./foreign-text.ts), or somebody else than
 *  the person wrote in it. */
export async function chatHasForeignText(projectId: string, conversationId: string, personId: string): Promise<boolean> {
  const m = schema.projectChatMessages;
  const rows = await db
    .select({ transcript: m.transcript, actions: m.actions, origin: m.origen, author: m.autorId })
    .from(m)
    .where(and(eq(m.projectId, projectId), eq(m.conversation, conversationId)));
  if (rows.some((r) => (r.author !== null && r.author !== personId) || BROUGHT_BY_OTHERS.has((r.origin as { kind?: string } | null)?.kind ?? "") || foreignSteps(r.actions) || carriesForeignText(messagesOf(r.transcript)))) return true;
  const children = await db
    .select({ transcript: t.transcript, actions: t.actions, outcome: t.outcome })
    .from(t)
    .innerJoin(m, eq(m.id, t.chatRowId))
    .where(and(eq(t.projectId, projectId), eq(m.conversation, conversationId)));
  return children.some((r) => r.outcome?.fetched === true || foreignSteps(r.actions) || carriesForeignText(messagesOf(r.transcript)));
}
