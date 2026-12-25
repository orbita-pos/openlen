// A PRESS ON THE CARD OF A CHAT LEN PROPOSED (spec local 2026-12-24-chats-hijos, §5.1): `POST { verb, locale }` → 200
// `{ proposal }`; 404 if it isn't the caller's; 409 `{ error, proposal? }` if it was settled already or there is no room
// for another chat now (it can be pressed again). Opening a chat edits the project: a view-only member gets 404.
import { z } from "zod";

import { chatForRequest } from "@/lib/agent-chats/access";
import { childChatsEnabled } from "@/lib/agent-chats/children/enabled";
import { pressProposal, proposalOf } from "@/lib/agent-chats/children/proposals";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const Press = z.object({ verb: z.enum(["open", "dismiss"]), locale: z.string().max(10).optional() });

export const POST = paraLaApp(async (req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  if (!childChatsEnabled()) return json({ error: "not_found" }, 404);
  const body = Press.safeParse(await req.json().catch(() => null));
  if (!body.success) return json({ error: "invalid_body" }, 400);
  const row = await proposalOf((await ctx.params).id, personId);
  if (!row || !(await chatForRequest(personId, row.chatId, "editar"))) return json({ error: "not_found" }, 404);
  const r = await pressProposal(row.id, personId, body.data.verb, body.data.locale ?? null);
  if (r.ok) return json({ proposal: r.proposal });
  return json({ error: r.error, ...(r.proposal ? { proposal: r.proposal } : {}) }, r.error === "not_found" ? 404 : 409);
});

export const OPTIONS = respuestaPrevia;
