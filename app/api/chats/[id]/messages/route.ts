// A CHAT'S HISTORY (spec local 2026-11-28-varios-chats-como-claude-code, «APIs»): `{ chatHistory, startsWith? }` in the
// shape of a project's `chatHistory`, newest page first, `?before=<row>` for the one before it. For an agent's chat that
// hasn't started, also her file's first message (`startsWith`, as /api/assistants/[id]/chat). The caller's only (404
// otherwise), with the session or the phone's key.
import { chatForRequest } from "@/lib/agent-chats/access";
import { firstMessageOf } from "@/lib/assistants/agent-file";
import { assistantById } from "@/lib/assistants/store";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { CHAT_LIMIT, getChatMessages } from "@/lib/projects/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export const GET = paraLaApp(async (req: Request, ctx: Ctx): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  const chat = await chatForRequest(personId, (await ctx.params).id);
  if (!chat) return json({ error: "not_found" }, 404);
  const q = new URL(req.url).searchParams;
  const before = q.get("before")?.slice(0, 100) || undefined;
  const limit = Math.min(Math.max(Number(q.get("limit")) || CHAT_LIMIT, 1), CHAT_LIMIT);
  const chatHistory = await getChatMessages(chat.projectId, { conversationId: chat.id, ...(before ? { before } : {}), limit });
  let startsWith: string | null = null;
  if (chat.assistantId && !before && chatHistory.length === 0) {
    const a = await assistantById(chat.assistantId).catch(() => null);
    startsWith = a ? await firstMessageOf(personId, a.agentType ?? null, 0, a.openedAt ?? null).catch(() => null) : null;
  }
  return json({ chatHistory, projectId: chat.projectId, assistantId: chat.assistantId, ...(startsWith ? { startsWith } : {}) });
});

export const OPTIONS = respuestaPrevia;
