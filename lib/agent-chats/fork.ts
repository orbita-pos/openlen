/**
 * BRANCH A CHAT WITH SIDE-QUESTION EXCHANGES.
 *
 * Creates a new `agentChats` session titled `btw: <first question>` (up to 80 chars), copies all
 * completed `projectChatMessages` rows from the source chat in `(createdAt, id)` order so the
 * provider's KV cache prefix carries over, and appends the side-question exchanges as real turns
 * (without `<system-reminder>`, so Len or the assistant has full tools on the next message).
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, ne } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { AgentChatRow } from "@/lib/db/schema";
import { CHAT_TITLE_MAX, createChat, getChat, renameChat, type ChatOwner } from "@/lib/agent-chats/store";
import { splitLeadingQuotes, type SideQuestionExchange } from "@/lib/agent/side-question";
import { transcripcionParaGuardar } from "@/lib/agent/transcripcion";
import { ESTADO_EN_CURSO } from "@/lib/projects/stored-turn";

export function btwBranchTitle(firstQuestion: string): string {
  const { quotes, rest } = splitLeadingQuotes(firstQuestion);
  const base = rest.trim() || quotes[0] || firstQuestion;
  const singleLine = base.replace(/\s+/g, " ").trim();
  const raw = singleLine ? `btw: ${singleLine}` : "btw";
  return raw.length > CHAT_TITLE_MAX ? `${raw.slice(0, CHAT_TITLE_MAX - 1).trimEnd()}…` : raw;
}

export async function forkChatFromBtw(opts: {
  readonly owner: ChatOwner;
  readonly personId: string;
  readonly isMember: boolean;
  readonly sourceConversationId?: string | null;
  readonly exchanges: readonly SideQuestionExchange[];
  readonly page?: string | null;
}): Promise<AgentChatRow> {
  const validExchanges = opts.exchanges
    .map((e) => ({ question: e.question.trim(), response: e.response.trim() }))
    .filter((e) => e.question.length > 0 && e.response.length > 0);
  if (validExchanges.length === 0) {
    throw new Error("no_exchanges_to_fork");
  }

  const title = btwBranchTitle(validExchanges[0]!.question);
  const newChat = await createChat(opts.owner, {
    createdBy: opts.personId,
    title,
    byPerson: true,
  });
  await renameChat(newChat.id, title);

  let baseTimeMs = Date.now() - (validExchanges.length + 1) * 10;

  if (opts.sourceConversationId) {
    const source = await getChat(opts.sourceConversationId);
    if (
      source &&
      source.projectId === opts.owner.projectId &&
      source.assistantId === opts.owner.assistantId
    ) {
      const t = schema.projectChatMessages;
      const sourceRows = await db
        .select()
        .from(t)
        .where(
          and(
            eq(t.projectId, opts.owner.projectId),
            eq(t.conversation, source.id),
            ne(t.status, ESTADO_EN_CURSO),
          ),
        )
        .orderBy(asc(t.createdAt), asc(t.id));

      if (sourceRows.length > 0) {
        const lastMs = sourceRows[sourceRows.length - 1]!.createdAt.getTime();
        baseTimeMs = Math.max(baseTimeMs, lastMs + 1);
        await db.insert(t).values(
          sourceRows.map((row) => ({
            id: randomUUID(),
            projectId: row.projectId,
            conversation: newChat.id,
            tipo: row.tipo,
            menciones: row.menciones,
            userText: row.userText,
            attachedImage: row.attachedImage,
            attachedFiles: row.attachedFiles,
            autorId: row.autorId,
            origen: row.origen,
            assistantReasoning: row.assistantReasoning,
            actions: row.actions,
            toolResults: row.toolResults,
            transcript: row.transcript,
            compaction: row.compaction,
            page: row.page,
            status: row.status,
            endReason: row.endReason,
            centicredits: row.centicredits,
            durationMs: row.durationMs,
            createdAt: row.createdAt,
          })),
        );
      }
    }
  }

  const autorId = opts.isMember ? opts.personId : null;
  await db.insert(schema.projectChatMessages).values(
    validExchanges.map((ex, idx) => ({
      id: randomUUID(),
      projectId: opts.owner.projectId,
      conversation: newChat.id,
      userText: ex.question.slice(0, 4000),
      assistantReasoning: ex.response.slice(0, 20_000),
      autorId,
      page: opts.page ?? null,
      status: "applied",
      transcript: transcripcionParaGuardar(
        [
          { role: "user", content: ex.question },
          { role: "assistant", content: ex.response },
        ],
        new Map(),
      ),
      createdAt: new Date(baseTimeMs + idx + 1),
    })),
  );

  return newChat;
}
