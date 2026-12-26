// DURABLE MAILBOX & DISCOVERY FOR CROSS-SESSION CHAT MESSAGING (spec local 2026-12-09-paso-2b-chats-entre-sesiones, Paso 2b).
// Mirrors `lib/assistants/messages/store.ts` with atomic UPDATE...RETURNING claims and adds
// cross-project peer discovery scoped strictly by server-verified user co-membership (`canUseChat`).
import "server-only";

import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, max, ne, notInArray, or, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { StoredPeerMessage } from "@/lib/projects/types";
import { chatForRequest } from "@/lib/agent-chats/access";
import { displayTitle, getChat } from "@/lib/agent-chats/store";
import { visibleText } from "@/lib/agent-chats/children/policy";
import { liveConversations } from "@/lib/agent/direcciones";
import {
  PEER_HELD_DAYS,
  PEER_RESUME_HOURS,
  type PeerDeliveryPriority,
  type PeerHeldReason,
  type PeerKind,
  type PeerMessageStatus,
} from "./policy";

export type { PeerDeliveryPriority, PeerHeldReason, PeerMessageStatus };

export interface PeerChatMessage {
  readonly id: string;
  readonly fromProjectId: string;
  readonly toProjectId: string;
  readonly fromChatId: string;
  readonly toChatId: string;
  readonly senderUserId: string;
  readonly text: string;
  readonly summary: string | null;
  readonly kind: PeerKind;
  readonly wakes: boolean;
  readonly ownerWords: string | null;
  readonly priority: PeerDeliveryPriority;
  readonly hopChain: readonly string[];
  readonly status: PeerMessageStatus;
  readonly heldReason: PeerHeldReason | null;
  readonly createdAt: Date;
  readonly deliveringAt: Date | null;
  readonly deliveredAt: Date | null;
}

export interface ReachableChat {
  readonly id: string;
  readonly title: string;
  readonly projectId: string;
  readonly projectTitle: string;
  readonly assistantId: string | null;
  readonly sameProject: boolean;
  readonly status: "busy" | "idle";
  readonly lastActiveAt: Date;
}

const m = schema.chatPeerMessages;
const chats = schema.agentChats;
const projects = schema.projects;
const members = schema.projectMembers;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_LIST_CHATS = 30;

export function toMessage(r: typeof m.$inferSelect): PeerChatMessage {
  return {
    id: r.id,
    fromProjectId: r.fromProjectId,
    toProjectId: r.toProjectId,
    fromChatId: r.fromChatId,
    toChatId: r.toChatId,
    senderUserId: r.senderUserId,
    text: r.text,
    summary: r.summary,
    kind: r.kind,
    wakes: r.wakes,
    ownerWords: r.ownerWords,
    priority: r.priority,
    hopChain: Array.isArray(r.hopChain) ? r.hopChain : [],
    status: r.status,
    heldReason: r.heldReason,
    createdAt: r.createdAt,
    deliveringAt: r.deliveringAt,
    deliveredAt: r.deliveredAt,
  };
}

/** Writes a peer message as `pending` before any mid-turn steer or server wake. */
export async function addPeerMessage(input: {
  readonly fromProjectId: string;
  readonly toProjectId: string;
  readonly fromChatId: string;
  readonly toChatId: string;
  readonly senderUserId: string;
  readonly text: string;
  readonly summary?: string | null;
  readonly ownerWords: string | null;
  readonly priority: PeerDeliveryPriority;
  readonly hopChain: readonly string[];
  readonly kind?: PeerKind;
  readonly wakes?: boolean;
}): Promise<PeerChatMessage> {
  const [row] = await db
    .insert(m)
    .values({
      fromProjectId: input.fromProjectId,
      toProjectId: input.toProjectId,
      fromChatId: input.fromChatId,
      toChatId: input.toChatId,
      senderUserId: input.senderUserId,
      text: input.text,
      summary: input.summary ?? null,
      ownerWords: input.ownerWords,
      priority: input.priority,
      hopChain: [...input.hopChain],
      kind: input.kind ?? "message",
      wakes: input.wakes ?? false,
    })
    .returning();
  return toMessage(row!);
}

/** When a person last typed in either `chatA` or `chatB` (`agentChats.lastPersonAt`, `timestamptz`). Null if never. */
export async function lastHumanMessageAt(chatA: string, chatB: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: max(chats.lastPersonAt) })
    .from(chats)
    .where(inArray(chats.id, [chatA, chatB]));
  if (!row?.at) return null;
  return row.at instanceof Date ? row.at : new Date(row.at);
}

/** Count of non-expired peer messages exchanged between `chatA` and `chatB` (either direction) since `since`. */
export async function messagesBetweenSince(
  chatA: string,
  chatB: string,
  since: Date | null,
  now: Date = new Date(),
): Promise<number> {
  const keptUntil = new Date(now.getTime() - PEER_HELD_DAYS * DAY);
  const pair = or(
    and(eq(m.fromChatId, chatA), eq(m.toChatId, chatB)),
    and(eq(m.fromChatId, chatB), eq(m.toChatId, chatA)),
  );
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(m)
    .where(
      and(
        pair,
        eq(m.kind, "message"),
        ne(m.status, "expired"),
        or(notInArray(m.status, ["held", "pending"]), gte(m.createdAt, keptUntil)),
        since ? gt(m.createdAt, since) : undefined,
      ),
    );
  return row?.n ?? 0;
}

/** Marks a `pending` peer message as `delivering` (steering a busy turn or waking an idle one). */
export async function markDelivering(id: string, at: Date): Promise<void> {
  await db.update(m).set({ status: "delivering", deliveringAt: at }).where(and(eq(m.id, id), eq(m.status, "pending")));
}

/** Marks a single mid-turn steered message as `delivered` once `loop.ts` consumes it. */
export async function markDeliveredMidTurn(id: string, rowId: string | null, at: Date): Promise<void> {
  await db
    .update(m)
    .set({ status: "delivered", deliveredAt: at, readByRow: rowId })
    .where(and(eq(m.id, id), inArray(m.status, ["pending", "delivering"])));
}

/** Keeps these messages waiting without waking anyone, with `reason`; they ride along with the next user turn. */
export async function hold(ids: readonly string[], reason: PeerHeldReason): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(m)
    .set({ status: "held", heldReason: reason })
    .where(and(inArray(m.id, [...ids]), inArray(m.status, ["pending", "delivering"])));
}

/** Atomically claims all unread, non-expired peer messages addressed to `toChatId`, oldest first. `rideAlong`: a turn the
 *  person started, which leaves the children's reports already on their way to the turn that carries them (one that was
 *  put into this very turn would be read twice). */
export async function claimForChat(toChatId: string, rowId: string, at: Date, o: { readonly rideAlong?: boolean } = {}): Promise<PeerChatMessage[]> {
  const cutoff = new Date(at.getTime() - PEER_HELD_DAYS * DAY);
  const rows = await db
    .update(m)
    .set({ status: "delivered", deliveredAt: at, readByRow: rowId })
    .where(
      and(
        eq(m.toChatId, toChatId),
        inArray(m.status, ["pending", "delivering", "held"]),
        gte(m.createdAt, cutoff),
        o.rideAlong ? or(ne(m.status, "delivering"), ne(m.kind, "report")) : undefined,
      ),
    )
    .returning();
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)).map(toMessage);
}

/** Returns claimed `delivered` messages to `held` if the turn failed before reading them (e.g. `no_credits`). */
export async function releaseToHeld(ids: readonly string[], reason: "no_credits"): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(m)
    .set({ status: "held", heldReason: reason, deliveredAt: null, readByRow: null })
    .where(and(inArray(m.id, [...ids]), eq(m.status, "delivered")));
}

/** Expires stale unread rows and returns `delivering` rows left in flight by a previous server process. */
export async function toResume(now: Date = new Date()): Promise<PeerChatMessage[]> {
  const heldCutoff = new Date(now.getTime() - PEER_HELD_DAYS * DAY);
  const deliveringCutoff = new Date(now.getTime() - PEER_RESUME_HOURS * HOUR);
  await db
    .update(m)
    .set({ status: "expired" })
    .where(and(inArray(m.status, ["pending", "held"]), lt(m.createdAt, heldCutoff)));
  await db
    .update(m)
    .set({ status: "expired" })
    .where(and(eq(m.status, "delivering"), or(isNull(m.deliveringAt), lt(m.deliveringAt, deliveringCutoff))));
  const rows = await db
    .select()
    .from(m)
    .where(and(eq(m.status, "delivering"), gte(m.deliveringAt, deliveringCutoff)));
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)).map(toMessage);
}

export interface ChatMeta {
  readonly title: string;
  readonly projectId: string;
  readonly projectTitle: string;
  readonly assistantId: string | null;
  /** The mode the turns the server starts there run in; none: Len. */
  readonly mode?: string | null;
}

/** Looks up display titles and project titles for a set of chat IDs (best-effort fallback to ID). */
export async function chatMetaOf(chatIds: readonly string[]): Promise<Map<string, ChatMeta>> {
  const unique = [...new Set(chatIds.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({
      id: chats.id,
      title: chats.title,
      customTitle: chats.customTitle,
      projectId: chats.projectId,
      assistantId: chats.assistantId,
      mode: chats.mode,
      projectTitle: projects.title,
    })
    .from(chats)
    .innerJoin(projects, eq(chats.projectId, projects.id))
    .where(inArray(chats.id, unique));
  const out = new Map<string, ChatMeta>();
  for (const r of rows) {
    out.set(r.id, {
      title: displayTitle(r, null) || r.id,
      projectId: r.projectId,
      projectTitle: r.projectTitle?.trim() || r.projectId,
      assistantId: r.assistantId,
      mode: r.mode,
    });
  }
  return out;
}

/**
 * Lists chats reachable by `senderUserId` from the current chat across sessions:
 * - From an agent chat (`currentAssistantId` set): sibling chats of that same agent.
 * - From a Len chat (`currentAssistantId` null): Len chats of the current project first, followed by Len chats
 *   of any other project `senderUserId` owns or can edit (`rol = 'editor'`).
 * Never exposes private agents of another user or projects the caller cannot edit.
 */
export async function listReachableChats(o: {
  readonly userId: string;
  readonly currentChatId: string;
  readonly currentProjectId: string;
  readonly currentAssistantId: string | null;
  readonly query?: string;
  readonly projectFilter?: string;
  readonly limit?: number;
}): Promise<ReachableChat[]> {
  const limit = Math.min(Math.max(1, o.limit ?? MAX_LIST_CHATS), 50);
  const queryNorm = o.query?.trim().toLowerCase() || "";
  const projectFilterNorm = o.projectFilter?.trim().toLowerCase() || "";
  const notScheduledOnly = or(isNull(chats.scheduledTaskId), isNotNull(chats.lastPersonAt));

  let rows: {
    id: string;
    title: string;
    customTitle: string | null;
    projectId: string;
    projectTitle: string | null;
    assistantId: string | null;
    lastActiveAt: Date;
  }[];

  if (o.currentAssistantId) {
    rows = await db
      .select({
        id: chats.id,
        title: chats.title,
        customTitle: chats.customTitle,
        projectId: chats.projectId,
        projectTitle: projects.title,
        assistantId: chats.assistantId,
        lastActiveAt: chats.lastActiveAt,
      })
      .from(chats)
      .innerJoin(projects, eq(chats.projectId, projects.id))
      .where(
        and(
          eq(chats.projectId, o.currentProjectId),
          eq(chats.assistantId, o.currentAssistantId),
          isNull(chats.deletedAt),
          ne(chats.id, o.currentChatId),
          notScheduledOnly,
        ),
      )
      .orderBy(desc(chats.lastActiveAt))
      .limit(100);
  } else {
    // Projects `userId` owns or can edit as a member (same rule as `lib/projects/acceso.ts`: dueno or editor).
    const editableProjects = await db
      .select({ id: projects.id })
      .from(projects)
      .leftJoin(members, and(eq(members.projectId, projects.id), eq(members.userId, o.userId)))
      .where(or(eq(projects.userId, o.userId), eq(members.rol, "editor")));
    const projectIds = [...new Set([o.currentProjectId, ...editableProjects.map((p) => p.id)])];
    if (projectIds.length === 0) return [];
    rows = await db
      .select({
        id: chats.id,
        title: chats.title,
        customTitle: chats.customTitle,
        projectId: chats.projectId,
        projectTitle: projects.title,
        assistantId: chats.assistantId,
        lastActiveAt: chats.lastActiveAt,
      })
      .from(chats)
      .innerJoin(projects, eq(chats.projectId, projects.id))
      .where(
        and(
          inArray(chats.projectId, projectIds),
          isNull(chats.assistantId),
          isNull(chats.deletedAt),
          ne(chats.id, o.currentChatId),
          notScheduledOnly,
        ),
      )
      .orderBy(desc(chats.lastActiveAt))
      .limit(150);
  }

  const busy = liveConversations();
  const mapped: ReachableChat[] = rows
    .map((r) => {
      const title = displayTitle(r, null) || "(untitled chat)";
      const projectTitle = r.projectTitle?.trim() || r.projectId;
      return {
        id: r.id,
        title,
        projectId: r.projectId,
        projectTitle,
        assistantId: r.assistantId,
        sameProject: r.projectId === o.currentProjectId,
        status: busy.has(r.id) ? ("busy" as const) : ("idle" as const),
        lastActiveAt: r.lastActiveAt,
      };
    })
    .filter((item) => {
      if (projectFilterNorm && item.projectId.toLowerCase() !== projectFilterNorm && !item.projectTitle.toLowerCase().includes(projectFilterNorm)) {
        return false;
      }
      if (queryNorm && !item.title.toLowerCase().includes(queryNorm) && !item.projectTitle.toLowerCase().includes(queryNorm)) {
        return false;
      }
      return true;
    });

  // Same-project chats first, then busy before idle within recency.
  mapped.sort((a, b) => {
    if (a.sameProject !== b.sameProject) return a.sameProject ? -1 : 1;
    if (a.status !== b.status) return a.status === "busy" ? -1 : 1;
    return b.lastActiveAt.getTime() - a.lastActiveAt.getTime();
  });

  return mapped.slice(0, limit);
}

/** Verifies that `targetChatId` exists, is not `currentChatId`, matches surface compatibility, and `userId` has edit
 *  permission on it (server-stamped co-membership check). */
export async function resolveTargetChat(o: {
  readonly userId: string;
  readonly currentChatId: string;
  readonly currentProjectId: string;
  readonly currentAssistantId: string | null;
  readonly targetChatId: string;
}): Promise<
  | { readonly ok: true; readonly chat: { readonly id: string; readonly title: string; readonly projectId: string; readonly projectTitle: string; readonly assistantId: string | null } }
  | { readonly ok: false; readonly error: "self" | "not_found" | "incompatible" }
> {
  if (o.targetChatId === o.currentChatId) return { ok: false, error: "self" };
  const row = await chatForRequest(o.userId, o.targetChatId, "editar");
  if (!row) return { ok: false, error: "not_found" };
  // Agent chats talk to sibling chats of the same agent (Len <-> Agent uses `message_len` / `message_agent`).
  if (o.currentAssistantId !== null) {
    if (row.assistantId !== o.currentAssistantId || row.projectId !== o.currentProjectId) {
      return { ok: false, error: "incompatible" };
    }
  } else if (row.assistantId !== null) {
    return { ok: false, error: "incompatible" };
  }
  const meta = await chatMetaOf([row.id]);
  const info = meta.get(row.id);
  return {
    ok: true,
    chat: {
      id: row.id,
      title: info?.title || displayTitle(row, null) || row.id,
      projectId: row.projectId,
      projectTitle: info?.projectTitle || row.projectId,
      assistantId: row.assistantId,
    },
  };
}

/** Reads the sender chat's display title & project title (used for outgoing `<cross-session-message>` metadata). */
export async function senderChatInfo(chatId: string): Promise<{ readonly title: string; readonly projectTitle: string }> {
  const meta = await chatMetaOf([chatId]);
  const info = meta.get(chatId);
  if (info) return { title: info.title, projectTitle: info.projectTitle };
  const row = await getChat(chatId).catch(() => null);
  return { title: (row ? displayTitle(row, null) : "") || chatId, projectTitle: row?.projectId ?? "" };
}

/** Loads delivered peer messages attached to a set of chat row IDs (for hydrating mid-turn bubbles on reload).
 *  Ordered oldest-delivered first within each row. */
export async function deliveredPeerMessagesByRow(
  rowIds: readonly string[],
  targetProjectId: string,
): Promise<Map<string, StoredPeerMessage[]>> {
  const unique = [...new Set(rowIds.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select()
    .from(m)
    .where(and(inArray(m.readByRow, unique), eq(m.status, "delivered")));
  if (rows.length === 0) return new Map();
  rows.sort(
    (a, b) =>
      (a.deliveredAt?.getTime() ?? a.createdAt.getTime()) - (b.deliveredAt?.getTime() ?? b.createdAt.getTime()) ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  );
  const meta = await chatMetaOf(rows.map((r) => r.fromChatId)).catch(() => new Map());
  const out = new Map<string, StoredPeerMessage[]>();
  for (const r of rows) {
    if (!r.readByRow) continue;
    const info = meta.get(r.fromChatId);
    const crossProject = r.fromProjectId !== targetProjectId;
    const item: StoredPeerMessage = {
      fromChatId: r.fromChatId,
      fromTitle: info?.title || r.fromChatId,
      fromProjectId: r.fromProjectId,
      ...(crossProject ? { fromProjectTitle: info?.projectTitle || r.fromProjectId } : {}),
      ...(r.summary ? { summary: r.summary } : {}),
      ...(r.kind !== "message" ? { kind: r.kind } : {}),
      text: visibleText(r.kind, r.text),
    };
    const list = out.get(r.readByRow);
    if (list) list.push(item);
    else out.set(r.readByRow, [item]);
  }
  return out;
}
