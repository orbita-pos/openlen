/**
 * POST /api/chats/fork — Branch a chat session from `/btw` exchanges.
 *
 * Branches a chat session into a new `agentChats` session titled `btw: <first question>`,
 * copying all completed rows of `sourceConversationId` in order (so the provider's KV cache
 * carries over) and appending the side-question exchanges as real turns so the person can
 * continue with full tools.
 */
import { z } from "zod";

import { chatOwnerForRequest } from "@/lib/agent-chats/access";
import { forkChatFromBtw } from "@/lib/agent-chats/fork";
import { MAX_SIDE_HISTORY, MAX_SIDE_QUESTION_CHARS } from "@/lib/agent/side-question";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { accesoAlProyecto } from "@/lib/projects/acceso";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const Id = z.string().trim().min(1).max(100);
const ForkBody = z
  .object({
    projectId: Id.optional(),
    assistantId: Id.optional(),
    sourceConversationId: Id.nullable().optional(),
    page: z.string().trim().max(200).nullable().optional(),
    exchanges: z
      .array(
        z.object({
          question: z.string().trim().min(1).max(MAX_SIDE_QUESTION_CHARS),
          response: z.string().trim().min(1).max(20_000),
        }),
      )
      .min(1)
      .max(MAX_SIDE_HISTORY),
  })
  .refine((b) => Boolean(b.projectId || b.assistantId), {
    message: "projectId or assistantId is required",
  });

export const POST = paraLaApp(async (req: Request): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);

  const parsed = ForkBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid_body" }, 400);
  const body = parsed.data;

  const owner = await chatOwnerForRequest(
    personId,
    body.assistantId ? { assistantId: body.assistantId } : { projectId: body.projectId ?? null },
    "editar",
  );
  if (!owner) return json({ error: "not_found" }, 404);

  let isMember = false;
  if (!owner.assistantId) {
    const acceso = await accesoAlProyecto(owner.projectId, personId).catch(() => null);
    isMember = Boolean(acceso && acceso.rol !== "dueno");
  }

  const chat = await forkChatFromBtw({
    owner,
    personId,
    isMember,
    sourceConversationId: body.sourceConversationId ?? null,
    exchanges: body.exchanges,
    page: body.page ?? null,
  });

  return json({ id: chat.id, title: chat.customTitle || chat.title }, 201);
});

export const OPTIONS = respuestaPrevia;
