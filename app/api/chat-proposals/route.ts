// THE CARDS OF THE CHATS LEN PROPOSED in a chat (spec local 2026-12-24-chats-hijos): `GET ?chat=<id>` → `{ proposals }`,
// the caller's own, oldest first. With the session or the phone's key.
import { chatForRequest } from "@/lib/agent-chats/access";
import { childChatsEnabled } from "@/lib/agent-chats/children/enabled";
import { proposalsOfChat } from "@/lib/agent-chats/children/proposals";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export const GET = paraLaApp(async (req: Request): Promise<Response> => {
  const personId = await usuarioDeLaPeticion(req);
  if (!personId) return json({ error: "unauthorized" }, 401);
  if (!childChatsEnabled()) return json({ proposals: [] });
  const chat = await chatForRequest(personId, new URL(req.url).searchParams.get("chat") ?? "");
  if (!chat) return json({ error: "not_found" }, 404);
  return json({ proposals: await proposalsOfChat(chat.id, personId) });
});

export const OPTIONS = respuestaPrevia;
