// THE CARDS OF THE CHATS LEN PROPOSES (spec local 2026-12-24-chats-hijos, §5.1): one row each, pressed by the person it
// was shown to. Compare-and-swap before opening, so two presses open one chat. A chat opened at once leaves one too,
// already «opened»: the way to it from the answer that opened it.
import { and, asc, eq, isNull } from "drizzle-orm";

import { sparkSubagentsAvailable } from "@/lib/agent/subagents/spark";
import { db, schema } from "@/lib/db";
import type { ChatProposalRow } from "@/lib/db/schema";

import { openChildChat, type OpenInput, type OpenResult } from "./open";
import { PROPOSAL_DAYS } from "./policy";
import type { ChatProposalVerb, ChatProposalView } from "./types";

const p = schema.chatProposals;

export type NewProposal = Pick<ChatProposalRow, "projectId" | "chatId" | "chatRowId" | "personId" | "title" | "message" | "background" | "model"> & {
  /** The chat it opened, when Len opened it without a card to press. */
  readonly openedChatId?: string;
};

export function toProposalView(r: ChatProposalRow, now = Date.now()): ChatProposalView {
  const expired = r.state === "proposed" && now - r.createdAt.getTime() > PROPOSAL_DAYS * 86_400_000;
  return {
    id: r.id, chatId: r.chatId, chatRowId: r.chatRowId, title: r.title, message: r.message,
    model: r.model === "len-spark" ? "len-spark" : null,
    state: expired ? "expired" : r.state,
    openedChatId: r.openedChatId,
  };
}

export async function insertProposal(o: NewProposal): Promise<ChatProposalView> {
  const [row] = await db.insert(p).values({ ...o, ...(o.openedChatId ? { state: "opened" as const } : {}) }).returning();
  return toProposalView(row!);
}

export async function proposalsOfChat(chatId: string, personId: string): Promise<ChatProposalView[]> {
  const rows = await db.select().from(p).where(and(eq(p.chatId, chatId), eq(p.personId, personId))).orderBy(asc(p.createdAt));
  return rows.map((r) => toProposalView(r));
}

export async function proposalOf(id: string, personId: string): Promise<ChatProposalRow | null> {
  const [row] = await db.select().from(p).where(and(eq(p.id, id), eq(p.personId, personId))).limit(1);
  return row ?? null;
}

async function move(id: string, from: ChatProposalRow["state"], to: Partial<Pick<ChatProposalRow, "state" | "openedChatId">>): Promise<ChatProposalRow | null> {
  const [row] = await db
    .update(p)
    .set({ ...to, updatedAt: new Date() })
    .where(and(eq(p.id, id), eq(p.state, from), isNull(p.openedChatId)))
    .returning();
  return row ?? null;
}

/** Len takes back a card of his own that isn't needed any more. */
export async function withdrawProposal(id: string, chatId: string, personId: string): Promise<ChatProposalView | null> {
  const row = await proposalOf(id, personId);
  if (!row || row.chatId !== chatId) return null;
  const moved = await move(id, "proposed", { state: "withdrawn" });
  return moved ? toProposalView(moved) : null;
}

export type PressResult =
  | { readonly ok: true; readonly proposal: ChatProposalView }
  | { readonly ok: false; readonly error: "not_found" | "already_settled" | Extract<OpenResult, { ok: false }>["error"]; readonly proposal?: ChatProposalView };

export async function pressProposal(
  id: string,
  personId: string,
  verb: ChatProposalVerb,
  locale: string | null,
  open: (input: OpenInput) => Promise<OpenResult> = openChildChat,
): Promise<PressResult> {
  const row = await proposalOf(id, personId);
  if (!row) return { ok: false, error: "not_found" };
  const settled = async (): Promise<PressResult> => {
    const now = await proposalOf(id, personId);
    return now ? { ok: false, error: "already_settled", proposal: toProposalView(now) } : { ok: false, error: "not_found" };
  };
  if (toProposalView(row).state !== "proposed") return settled();
  const taken = await move(id, "proposed", { state: verb === "open" ? "opened" : "dismissed" });
  if (!taken) return settled();
  if (verb === "dismiss") return { ok: true, proposal: toProposalView(taken) };
  let opened: OpenResult;
  try {
    opened = await open({
      parentChatId: row.chatId,
      projectId: row.projectId,
      personId,
      title: row.title,
      message: row.message,
      background: row.background,
      mode: row.model === "len-spark" && sparkSubagentsAvailable({ userId: personId }) ? "mini" : null,
      locale,
    });
  } catch (err) {
    await move(id, "opened", { state: "proposed" });
    throw err;
  }
  if (!opened.ok) {
    const back = await move(id, "opened", { state: "proposed" });
    return { ok: false, error: opened.error, ...(back ? { proposal: toProposalView(back) } : {}) };
  }
  const done = await move(id, "opened", { openedChatId: opened.chatId });
  return { ok: true, proposal: toProposalView(done ?? { ...taken, openedChatId: opened.chatId }) };
}
