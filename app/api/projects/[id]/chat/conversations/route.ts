import { z } from "zod";
import { auth } from "@/auth";
import { createChat, displayTitle, findFallbackChat, getChat, listChats, touchChat } from "@/lib/agent-chats/store";
import { firstPromptsOf, isProjectOwner } from "@/lib/projects/chat";

// ─────────────────────────────────────────────────────────────────────────────
// LAS CHARLAS DEL PROYECTO, PARA LA WEB DE ANTES (plans/new-chat/, 03/10). Desde los chats con id
// (spec local 2026-11-28-varios-chats-como-claude-code) la web nueva usa /api/chats; esto sigue
// contestando a una pestaña vieja abierta durante el deploy, y se retira cuando la nueva esté fuera.
//
// GET  → los chats de Len del proyecto menos el que la pestaña vieja tiene abierto (el de respaldo),
//        con la forma de las «archivadas».
// POST { action: "new" }                      → un chat nuevo, que pasa a ser el de respaldo.
// POST { action: "reopen", conversation: id } → ese chat pasa a ser el de respaldo.
// Nada se archiva ni se reescribe: cada chat es suyo, como una sesión de Claude Code.
// ─────────────────────────────────────────────────────────────────────────────

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PostSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("new") }),
  z.object({ action: z.literal("reopen"), conversation: z.string().min(1).max(100) }),
]);

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  if (!(await isProjectOwner(id, session.user.id))) return json({ error: "not_found" }, 404);
  try {
    const owner = { projectId: id, assistantId: null };
    const open = (await findFallbackChat(owner))?.id ?? null;
    const chats = (await listChats(owner)).filter((c) => c.id !== open);
    const first = await firstPromptsOf(id, chats.map((c) => c.id));
    const conversations = chats.map((c) => ({
      id: c.id,
      title: displayTitle(c, first.get(c.id) ?? null).slice(0, 200),
      turns: 0,
      startedAt: c.createdAt.getTime(),
      endedAt: c.lastActiveAt.getTime(),
    }));
    return json({ conversations }, 200);
  } catch (err) {
    console.error("[projects/chat/conversations] list failed", err);
    return json({ error: "db_error" }, 500);
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  if (!(await isProjectOwner(id, session.user.id))) return json({ error: "not_found" }, 404);
  const parsed = PostSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? "invalid" }, 400);
  try {
    const before = (await findFallbackChat({ projectId: id, assistantId: null }))?.id ?? null;
    if (parsed.data.action === "new") {
      await createChat({ projectId: id, assistantId: null }, { createdBy: session.user.id, byPerson: true });
    } else {
      const chat = await getChat(parsed.data.conversation);
      if (!chat || chat.projectId !== id || chat.assistantId !== null) return json({ error: "not_found" }, 404);
      await touchChat(chat.id, "person");
    }
    return json({ ok: true, archived: before }, 200);
  } catch (err) {
    console.error("[projects/chat/conversations] change failed", err);
    return json({ error: "db_error" }, 500);
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
