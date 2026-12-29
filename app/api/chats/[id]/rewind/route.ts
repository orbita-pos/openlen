// EDITING A SENT MESSAGE, as Claude Code's /rewind: a new chat that goes on from before it. The one it comes from is
// never written to, and nothing is sent.
//   GET  ?turn=<row> → 200 { files: [{ path, gone }], stays } | 200 { cant, names? }: what would go back with it.
//   POST { turnId, files } → 201 { id, undone? }. With `files`, what Len changed from that message on goes back too, all of it or
//        nothing (409 { error: "cant", cant, names? }), and `undone.undoId` is a turn like any other for «Deshacer».
import { z } from "zod";

import { chatForRequest } from "@/lib/agent-chats/access";
import { copyRows } from "@/lib/agent-chats/copy-rows";
import { createChat, setGeneratedTitle, softDeleteChat } from "@/lib/agent-chats/store";
import { hayTurnoVivoEnElChat } from "@/lib/agent/direcciones";
import type { AgentChatRow } from "@/lib/db/schema";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { exigirAcceso } from "@/lib/projects/acceso";
import { conAutorDeLaPeticion } from "@/lib/projects/autor-del-cambio";
import { chatHasRunningTurn } from "@/lib/projects/chat";
import { lookAtRewind, rewindProject, rowsFrom } from "@/lib/projects/rewind";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const Body = z.object({ turnId: z.string().min(1).max(100), files: z.boolean() });

/** Whose project its changes are in. Null: an assistant's chat, which changes nothing. */
async function ownerOf(chat: AgentChatRow, personId: string): Promise<string | null> {
  if (chat.assistantId) return null;
  const access = await exigirAcceso(chat.projectId, personId, "editar");
  return access instanceof Response ? null : access.duenoId;
}

export const GET = paraLaApp(async (req: Request, ctx: Ctx): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  const chat = await chatForRequest(personId, (await ctx.params).id, "editar");
  const turn = new URL(req.url).searchParams.get("turn")?.slice(0, 100);
  const rows = chat && turn ? await rowsFrom(chat.projectId, chat.id, turn) : [];
  if (!chat || rows.length === 0) return json({ error: "not_found" }, 404);
  const ownerId = await ownerOf(chat, personId);
  return json(ownerId ? await lookAtRewind(chat.projectId, ownerId, rows) : { cant: "nothing" });
});

export const POST = paraLaApp(conAutorDeLaPeticion((req: Request, _ctx: Ctx) => usuarioDeLaPeticion(req), async (req: Request, ctx: Ctx): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  const chat = await chatForRequest(personId, (await ctx.params).id, "editar");
  if (!chat) return json({ error: "not_found" }, 404);
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return json({ error: "invalid_body" }, 400);
  if (hayTurnoVivoEnElChat(chat.id) || (await chatHasRunningTurn(chat.projectId, chat.id))) return json({ error: "turn_in_progress" }, 409);
  const rows = await rowsFrom(chat.projectId, chat.id, body.data.turnId);
  if (rows.length === 0) return json({ error: "not_found" }, 404);

  const ownerId = body.data.files ? await ownerOf(chat, personId) : null;
  // The chat first: a project that went back with no chat to go on from would be worse than an empty chat.
  const next = await createChat({ projectId: chat.projectId, assistantId: chat.assistantId }, { createdBy: personId, byPerson: true, mode: chat.mode });
  try {
    const last = await copyRows({ projectId: chat.projectId, from: chat.id, to: next.id, before: body.data.turnId });
    // From its first message it is another conversation: it gets a title of its own.
    const title = chat.customTitle || chat.title;
    if (last && title) await setGeneratedTitle(next.id, title);
    if (!ownerId) return json({ id: next.id }, 201);
    const undone = await rewindProject(chat.projectId, ownerId, rows);
    if (!("cant" in undone)) return json({ id: next.id, undone }, 201);
    await softDeleteChat(next.id);
    return json({ error: "cant", ...undone }, 409);
  } catch (error) {
    await softDeleteChat(next.id).catch(() => {});
    throw error;
  }
}));

export const OPTIONS = respuestaPrevia;
