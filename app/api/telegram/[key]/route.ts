// WHERE TELEGRAM CALLS (lib/telegram/connect.ts gives it this address, one per bot, and a secret): somebody wrote to a
// person's bot. No session: the secret is the credential. It answers as soon as the message is written down — Telegram
// sends it again otherwise — and the assistant answers later, by the Bot API.
import { assistantById } from "@/lib/assistants/store";
import { hookSecretMatches } from "@/lib/telegram/connect";
import { telegramEnabled } from "@/lib/telegram/enabled";
import { receiveUpdate } from "@/lib/telegram/run";
import { botByHook } from "@/lib/telegram/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** An update carries words and file numbers, never bytes. */
const MAX_BYTES = 256 * 1024;

const answer = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }): Promise<Response> {
  // A bot disconnected a moment ago, or off for its person: 200, so that Telegram doesn't insist.
  const { key } = await params;
  const bot = await botByHook(key);
  if (!bot) return answer(200);
  if (!hookSecretMatches(bot, req.headers.get("x-telegram-bot-api-secret-token"))) return answer(401);
  const personId = (await assistantById(bot.assistantId))?.personId;
  if (!personId || !telegramEnabled(personId)) return answer(200);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return answer(200);
  const update: unknown = await req.json().catch(() => null);
  if (update !== null) await receiveUpdate(bot, update);
  return answer(200);
}
