// ONE CHAT (spec local 2026-11-28-varios-chats-como-claude-code, «APIs»): PATCH `{ customTitle }` renames it ("" or null
// goes back to the generated title); DELETE takes it out of every list (its rows go with the retention) — never while a
// turn is working in it (409 `turn_in_progress`). The caller's only (404 otherwise), with the session or the phone's key.
import { z } from "zod";

import { chatForRequest } from "@/lib/agent-chats/access";
import { renameChat, softDeleteChat } from "@/lib/agent-chats/store";
import { hayTurnoVivoEnElChat } from "@/lib/agent/direcciones";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { chatHasRunningTurn } from "@/lib/projects/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const vacio = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });

const Renombrar = z.object({ customTitle: z.string().max(200).nullable() });

export const PATCH = paraLaApp(async (req: Request, ctx: Ctx): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  const chat = await chatForRequest(personId, (await ctx.params).id, "editar");
  if (!chat) return json({ error: "not_found" }, 404);
  const body = Renombrar.safeParse(await req.json().catch(() => null));
  if (!body.success) return json({ error: "invalid_body" }, 400);
  await renameChat(chat.id, body.data.customTitle?.trim() ? body.data.customTitle : null);
  return vacio();
});

export const DELETE = paraLaApp(async (req: Request, ctx: Ctx): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  const chat = await chatForRequest(personId, (await ctx.params).id, "editar");
  if (!chat) return json({ error: "not_found" }, 404);
  if (hayTurnoVivoEnElChat(chat.id) || (await chatHasRunningTurn(chat.projectId, chat.id))) return json({ error: "turn_in_progress" }, 409);
  await softDeleteChat(chat.id);
  return vacio();
});

export const OPTIONS = respuestaPrevia;
