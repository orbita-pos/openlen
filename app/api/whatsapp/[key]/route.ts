// WHERE THE INTERMEDIARY CALLS (lib/whatsapp/connect.ts gives it this address, one per number, and a secret): a customer
// wrote to a business, or its owner answered from their phone. No session: the signature over the exact bytes is the
// credential. It answers as soon as that is written down; the assistant answers the customer later.
import { decryptToken } from "@/lib/integrations/crypto";
import { readEvents, signatureMatches } from "@/lib/whatsapp/kapso";
import { receive } from "@/lib/whatsapp/run";
import { numberByHook } from "@/lib/whatsapp/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A call carries words and file numbers, never bytes. */
const MAX_BYTES = 1024 * 1024;

const answer = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }): Promise<Response> {
  // A number disconnected a moment ago: 200, so that it isn't sent again.
  const number = await numberByHook((await params).key);
  if (!number) return answer(200);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return answer(413);
  const raw = await req.text();
  if (!signatureMatches(raw, req.headers.get("x-webhook-signature"), decryptToken(number.hookSecret))) return answer(401);
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return answer(200);
  }
  await receive(number, readEvents(req.headers.get("x-webhook-event"), body));
  return answer(200);
}
