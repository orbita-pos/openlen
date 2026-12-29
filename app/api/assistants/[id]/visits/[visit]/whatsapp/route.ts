// THE OWNER IN A CUSTOMER'S WHATSAPP CHAT, from Conversaciones: writing to them (POST), which makes the assistant step
// aside, and letting her answer again (DELETE). Only her person, with their web session.
import { auth } from "@/auth";
import { assistantById } from "@/lib/assistants/store";
import { whatsappEnabled } from "@/lib/whatsapp/enabled";
import { giveBack, ownerReplies, type OwnerReply } from "@/lib/whatsapp/owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const STATUS: Record<Exclude<OwnerReply, "sent">, number> = { not_found: 404, empty: 400, closed: 409, whatsapp_down: 502 };

type Params = { params: Promise<{ id: string; visit: string }> };

async function own(id: string): Promise<Response | null> {
  const personId = (await auth())?.user?.id;
  if (!personId) return json({ error: "unauthorized" }, 401);
  if (!whatsappEnabled(personId)) return json({ error: "whatsapp_off" }, 404);
  return (await assistantById(id))?.personId === personId ? null : json({ error: "not_found" }, 404);
}

export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { id, visit } = await params;
  const refused = await own(id);
  if (refused) return refused;
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
  const r = await ownerReplies(id, visit, typeof body?.text === "string" ? body.text : "");
  return r === "sent" ? json({ sent: true }) : json({ error: r }, STATUS[r]);
}

export async function DELETE(_req: Request, { params }: Params): Promise<Response> {
  const { id, visit } = await params;
  const refused = await own(id);
  if (refused) return refused;
  return (await giveBack(id, visit)) ? json({ quiet: false }) : json({ error: "not_found" }, 404);
}
