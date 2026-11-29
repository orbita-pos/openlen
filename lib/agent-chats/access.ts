// WHO MAY SEE A CHAT, for the routes (spec local 2026-11-28-varios-chats-como-claude-code, «Tu espacio» and «APIs»):
// Len's chats of a project, whoever can read the project (a shared project's members too); an agent's chats, only its
// person. A chat that isn't the caller's answers as if it didn't exist (404), so ids can't be probed. Creating,
// renaming or deleting a Len chat is editing the project («editar»): a view-only member only reads (final review I6).
import { assistantsEnabled } from "@/lib/assistants/enabled";
import { assistantById } from "@/lib/assistants/store";
import type { AgentChatRow } from "@/lib/db/schema";
import { exigirAcceso, type Permiso } from "@/lib/projects/acceso";

import { canUseChat, getChat, type ChatOwner } from "./store";

async function canReadProject(projectId: string, personId: string, permiso: Permiso = "ver"): Promise<boolean> {
  const acceso = await exigirAcceso(projectId, personId, permiso).catch(() => null);
  return acceso !== null && !(acceso instanceof Response);
}

/** Whose chats a request names: `project` (Len's of it) or `assistant` (hers, at her home). Null when not the caller's. */
export async function chatOwnerForRequest(
  personId: string,
  q: { readonly projectId?: string | null; readonly assistantId?: string | null },
  permiso: Permiso = "ver",
): Promise<ChatOwner | null> {
  if (q.assistantId) {
    if (!assistantsEnabled()) return null;
    const a = await assistantById(q.assistantId).catch(() => null);
    return a && a.personId === personId ? { projectId: a.homeProjectId, assistantId: a.id } : null;
  }
  if (q.projectId) return (await canReadProject(q.projectId, personId, permiso)) ? { projectId: q.projectId, assistantId: null } : null;
  return null;
}

/** The chat, if the caller may use it. */
export async function chatForRequest(personId: string, chatId: string, permiso: Permiso = "ver"): Promise<AgentChatRow | null> {
  const row = await getChat(chatId).catch(() => null);
  if (!row) return null;
  const ok = await canUseChat(row, {
    personId,
    canReadProject: (projectId) => canReadProject(projectId, personId, permiso),
    assistantPersonId: async (assistantId) => (assistantsEnabled() ? ((await assistantById(assistantId).catch(() => null))?.personId ?? null) : null),
  });
  return ok ? row : null;
}
