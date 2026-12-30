// HER TELEGRAM (lib/telegram): what bot she answers through and to whom (GET), connecting it with BotFather's token
// (POST), the code the bot sent, typed here (PATCH), and taking it away (DELETE). Only her person, with their web
// session: who the bot answers never changes because of something written to it.
import { auth } from "@/auth";
import { siteLocaleOf } from "@/lib/assistants/names";
import { assistantById } from "@/lib/assistants/store";
import { connectBot, disconnectBot, pairPerson, telegramView } from "@/lib/telegram/connect";
import { telegramEnabled } from "@/lib/telegram/enabled";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

type Params = { params: Promise<{ id: string }> };

/** The assistant's id when it is the caller's; otherwise the answer to give. */
async function own(params: Params["params"]): Promise<string | Response> {
  const personId = (await auth())?.user?.id;
  if (!personId) return json({ error: "unauthorized" }, 401);
  if (!telegramEnabled(personId)) return json({ error: "telegram_off" }, 404);
  const a = await assistantById((await params).id);
  return a && a.personId === personId ? a.id : json({ error: "not_found" }, 404);
}

async function sent(req: Request): Promise<Record<string, unknown>> {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const id = await own(params);
  return typeof id === "string" ? json({ telegram: await telegramView(id) }) : id;
}

export async function POST(req: Request, { params }: Params): Promise<Response> {
  const id = await own(params);
  if (typeof id !== "string") return id;
  const { token, locale } = await sent(req);
  const r = await connectBot(id, typeof token === "string" ? token : "", siteLocaleOf(locale));
  if (r.ok) return json({ telegram: r.view });
  return json({ error: r.error }, r.error === "telegram_down" ? 502 : r.error === "bad_token" ? 400 : 409);
}

export async function PATCH(req: Request, { params }: Params): Promise<Response> {
  const id = await own(params);
  if (typeof id !== "string") return id;
  const { code } = await sent(req);
  const view = typeof code === "string" ? await pairPerson(id, code) : null;
  return view ? json({ telegram: view }) : json({ error: "bad_code" }, 400);
}

export async function DELETE(_req: Request, { params }: Params): Promise<Response> {
  const id = await own(params);
  if (typeof id !== "string") return id;
  await disconnectBot(id);
  return json({ telegram: null });
}
