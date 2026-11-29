// WHAT THE SERVER STARTS LANDS IN THE CHAT IT WAS BORN IN (spec local 2026-11-28-varios-chats-como-claude-code,
// Jesús's option «a», and the table «Lo que arranca el servidor»). Every server-started turn names its chat with one
// of these picks; the launcher (lib/agent/turnos-desde-el-servidor.ts) resolves it before queueing, and the turn's
// body carries the id. A chat made here is the server's (`byPerson: false`): it never becomes the fallback chat.
import { and, desc, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";

import { createChat, fallbackChat, findFallbackChat, getChat, type ChatOwner } from "./store";

export type ServerTurnChat =
  /** A scheduled or event task: the chat it was asked in; that chat gone (or a task from before) → the fallback, and
   *  with none a new chat titled with the task. */
  | { readonly kind: "stored"; readonly owner: ChatOwner; readonly conversationId: string | null; readonly titleIfNew: string }
  /** ask_len, a code thread, Len Watch, the tool creator: a new chat with its title. */
  | { readonly kind: "new"; readonly owner: ChatOwner; readonly title: string }
  /** An email, a visitor's request: the chat a person wrote in last (or a new one). */
  | { readonly kind: "fallback"; readonly owner: ChatOwner }
  /** A subagent's notice: the chat of the row that launched it. */
  | { readonly kind: "row"; readonly owner: ChatOwner; readonly rowId: string }
  /** A message between Len and an agent: the chat that last SENT the other way — `sentDirection` is the direction of
   *  the messages whose sender's chat is the answer's (Len's answer: the `to_agent` ones Len sent; the agent's: the
   *  `to_len` ones it sent). None → a new chat of the owner. */
  | {
      readonly kind: "lastWrote";
      readonly owner: ChatOwner;
      readonly assistantId: string;
      readonly projectId: string;
      readonly sentDirection: "to_len" | "to_agent";
    };

/** The chat id the turn runs in (never null: at worst a new chat). */
export async function chatForServerTurn(pick: ServerTurnChat, createdBy: string | null): Promise<string> {
  switch (pick.kind) {
    case "stored": {
      const stored = pick.conversationId ? await getChat(pick.conversationId) : null;
      if (stored && sameOwner(stored, pick.owner)) return stored.id;
      const fallback = await findFallbackChat(pick.owner);
      return fallback?.id ?? (await createChat(pick.owner, { createdBy, title: pick.titleIfNew, byPerson: false })).id;
    }
    case "new":
      return (await createChat(pick.owner, { createdBy, title: pick.title, byPerson: false })).id;
    case "fallback":
      return (await fallbackChat(pick.owner, createdBy)).id;
    case "row": {
      const [row] = await db
        .select({ conversation: schema.projectChatMessages.conversation })
        .from(schema.projectChatMessages)
        .where(eq(schema.projectChatMessages.id, pick.rowId))
        .limit(1);
      const launched = row?.conversation ? await getChat(row.conversation) : null;
      return launched && sameOwner(launched, pick.owner) ? launched.id : (await fallbackChat(pick.owner, createdBy)).id;
    }
    case "lastWrote": {
      const m = schema.agentLenMessages;
      const sent = await db
        .select({ from: m.fromConversationId })
        .from(m)
        .where(and(eq(m.assistantId, pick.assistantId), eq(m.projectId, pick.projectId), eq(m.direction, pick.sentDirection)))
        .orderBy(desc(m.createdAt))
        .limit(10);
      for (const { from } of sent) {
        const c = from ? await getChat(from) : null;
        if (c && sameOwner(c, pick.owner)) return c.id;
      }
      return (await createChat(pick.owner, { createdBy, byPerson: false })).id;
    }
  }
}

function sameOwner(row: { projectId: string; assistantId: string | null }, owner: ChatOwner): boolean {
  return row.projectId === owner.projectId && row.assistantId === owner.assistantId;
}
