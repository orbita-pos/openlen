// THE BUSINESS'S WHATSAPP (lib/whatsapp): the number her customers write to (GET), where to go to connect it (POST),
// whether that was finished (PATCH), and taking it away (DELETE). Only her person, with their web session.
import { auth } from "@/auth";
import { siteLocaleOf } from "@/lib/assistants/names";
import { assistantById, type AssistantRow } from "@/lib/assistants/store";
import { disconnectWhatsapp, finishConnecting, startConnecting, whatsappView, type ConnectError } from "@/lib/whatsapp/connect";
import { whatsappEnabled } from "@/lib/whatsapp/enabled";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const STATUS: Record<ConnectError, number> = { plan_required: 402, not_published: 409, number_taken: 409, whatsapp_down: 502 };

type Params = { params: Promise<{ id: string }> };

/** The assistant when it is the caller's; otherwise the answer to give. */
async function own(params: Params["params"]): Promise<AssistantRow | Response> {
  const personId = (await auth())?.user?.id;
  if (!personId) return json({ error: "unauthorized" }, 401);
  if (!whatsappEnabled(personId)) return json({ error: "whatsapp_off" }, 404);
  const a = await assistantById((await params).id);
  return a && a.personId === personId ? a : json({ error: "not_found" }, 404);
}

export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const a = await own(params);
  return a instanceof Response ? a : json({ whatsapp: await whatsappView(a.id) });
}

export async function POST(req: Request, { params }: Params): Promise<Response> {
  const a = await own(params);
  if (a instanceof Response) return a;
  const body = (await req.json().catch(() => null)) as { locale?: unknown } | null;
  const r = await startConnecting(a, siteLocaleOf(body?.locale));
  return "error" in r ? json(r, STATUS[r.error]) : json(r);
}

export async function PATCH(_req: Request, { params }: Params): Promise<Response> {
  const a = await own(params);
  if (a instanceof Response) return a;
  const r = await finishConnecting(a.id);
  return "error" in r ? json(r, STATUS[r.error]) : json({ whatsapp: r.view });
}

export async function DELETE(_req: Request, { params }: Params): Promise<Response> {
  const a = await own(params);
  if (a instanceof Response) return a;
  await disconnectWhatsapp(a.id);
  return json({ whatsapp: null });
}
