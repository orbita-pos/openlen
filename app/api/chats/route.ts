// THE CHATS (spec local 2026-11-28-varios-chats-como-claude-code, «APIs»), like Claude Code's session list.
//
// GET ?project=<id> → Len's chats of that project; ?assistant=<id> → that agent's. `{ sessions: [{ id, title,
//   lastActiveAt, createdAt, working, parentId, mode, state }] }`, newest first, not deleted, at most 100. `title` = a person's own title, else
//   the generated one, else the first thing written (Claude Code's `firstPrompt`).
// POST { projectId } | { assistantId } → 201 `{ id }`: a new chat (✎), the person's.
// With the session or the phone's key. A chat that isn't the caller's answers 404.
import { z } from "zod";

import { chatOwnerForRequest } from "@/lib/agent-chats/access";
import { createChat, displayTitle, listChats } from "@/lib/agent-chats/store";
import { titleBeingMade } from "@/lib/agent-chats/title";
import { hayTurnoVivoEnElChat } from "@/lib/agent/direcciones";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { firstPromptsOf } from "@/lib/projects/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const Id = z.string().min(1).max(100);
const Nuevo = z.union([z.object({ projectId: Id }), z.object({ assistantId: Id })]);

export const GET = paraLaApp(async (req: Request): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  const q = new URL(req.url).searchParams;
  const owner = await chatOwnerForRequest(personId, { projectId: q.get("project"), assistantId: q.get("assistant") });
  if (!owner) return json({ error: "not_found" }, 404);
  const chats = await listChats(owner);
  const first = await firstPromptsOf(owner.projectId, chats.filter((c) => !c.customTitle && !c.title).map((c) => c.id));
  // Hide empty placeholder chats that never received a message (no title, no first prompt, no human turn, not live).
  const visible = chats.filter((c) => {
    if (c.customTitle || c.title || c.lastPersonAt != null || first.has(c.id)) return true;
    return hayTurnoVivoEnElChat(c.id);
  });
  return json({
    sessions: visible.map((c) => ({
      id: c.id,
      title: displayTitle(c, first.get(c.id) ?? null),
      lastActiveAt: c.lastActiveAt.toISOString(),
      createdAt: c.createdAt.toISOString(),
      working: hayTurnoVivoEnElChat(c.id),
      // A child of another chat (spec local 2026-12-24-chats-hijos): who opened it, the mode it runs in and how it goes.
      parentId: c.parentChatId ?? null,
      mode: c.mode ?? null,
      state: c.childState ?? null,
      // Its title is being made right now: the list asks again until it arrives (found with real turns: it kept «Chat
      // nuevo»). Never a state a chat stays in — one whose title failed waits for its next turn, not for the list.
      titlePending: !c.customTitle && !c.title && titleBeingMade(c.id),
    })),
  });
});

export const POST = paraLaApp(async (req: Request): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  const body = Nuevo.safeParse(await req.json().catch(() => null));
  if (!body.success) return json({ error: "invalid_body" }, 400);
  const owner = await chatOwnerForRequest(personId, "assistantId" in body.data ? { assistantId: body.data.assistantId } : { projectId: body.data.projectId }, "editar");
  if (!owner) return json({ error: "not_found" }, 404);
  // Not the fallback yet: nobody wrote in it. The client keeps its id; its first message marks it (`touchChat` "person"),
  // as a Claude Code session counts from its first message. Marking it here made a reload open an empty chat.
  const chat = await createChat(owner, { createdBy: personId, byPerson: false });
  return json({ id: chat.id }, 201);
});

export const OPTIONS = respuestaPrevia;
